/*
  RAMAS DEFENSIVAS: caminos de error que casi nunca ocurren (base de datos
  caída, fallos de librería, condiciones de carrera). Se simulan con "stubs"
  para comprobar que el sistema responde con un error controlado y no se cae.
*/
const { test, before, after, describe, mock } = require('node:test');
const assert = require('node:assert/strict');
const { arrancar, crearCliente, CLIENTE_VALIDO } = require('./helpers/entorno');

let t, admin;
const KEY = { 'x-api-key': 'clave-de-prueba-0123456789' };
const mudo = (fn) => async (...a) => { const e = console.error; console.error = () => {}; try { return await fn(...a); } finally { console.error = e; } };

before(async () => {
    mock.timers.enable({ apis: ['setInterval'] }); // para disparar las limpiezas periódicas sin esperar 15 min
    t = await arrancar();
    admin = crearCliente(t.base, { rotar: true });
    await admin.post('/api/auth/login', { username: 'admin', password: 'AdminPrueba2026' });
});
after(() => t.cerrar());

/** Reemplaza obj[nombre] durante fn y lo restaura siempre. */
async function conStub(obj, nombre, reemplazo, fn) {
    const original = obj[nombre];
    obj[nombre] = reemplazo;
    try { return await fn(); } finally { obj[nombre] = original; }
}

async function pagada() {
    const c = () => crearCliente(t.base);
    const o = await c().post('/api/payment/crear-link', { monto: 5 }, { cabeceras: KEY });
    const ck = (await c().post('/api/payment/crear-checkout', { orderId: o.cuerpo.orderId, cliente: CLIENTE_VALIDO })).cuerpo.checkoutId;
    await c().get(`/api/payment/verificar?orderId=${o.cuerpo.orderId}&resourcePath=/v1/checkouts/${ck}/payment`);
    return { id: o.cuerpo.orderId, ck };
}

describe('limpiezas periódicas (15 min)', () => {
    test('las órdenes pendientes vencidas pasan a "expirado" y las sesiones vencidas se purgan', async () => {
        const { getDb } = require('../src/core/services/database');
        const o = await crearCliente(t.base).post('/api/payment/crear-link', { monto: 1 }, { cabeceras: KEY });
        getDb().prepare('UPDATE orders SET expira_en = ? WHERE order_id = ?').run(Date.now() - 5000, o.cuerpo.orderId);
        getDb().prepare("INSERT INTO sesiones (id, user_id, data, expires, creado_en, ultimo_uso) VALUES ('11111111111111111111111111111111', 1, '{}', 1, 1, 1)").run();
        mock.timers.tick(15 * 60 * 1000 + 10);
        assert.equal(getDb().prepare('SELECT estado FROM orders WHERE order_id = ?').get(o.cuerpo.orderId).estado, 'expirado');
        assert.equal(getDb().prepare("SELECT COUNT(*) AS c FROM sesiones WHERE id = '11111111111111111111111111111111'").get().c, 0);
    });
});

describe('errores inesperados llegan al manejador central (500 genérico)', () => {
    test('login: falla la verificación', async () => {
        const r = await conStub(t.app.locals.auth.servicio, 'verificarCredenciales', async () => { throw new Error('x'); },
            mudo(() => crearCliente(t.base).post('/api/auth/login', { username: 'admin', password: 'AdminPrueba2026' })));
        assert.equal(r.status, 500);
        assert.ok(r.cuerpo.errorId);
    });
    test('login: falla al guardar la sesión', async () => {
        const store = t.app.locals.auth.sesiones;
        const r = await conStub(store.sentencias.guardar, 'run', () => { throw new Error('disco lleno'); },
            mudo(() => crearCliente(t.base).post('/api/auth/login', { username: 'admin', password: 'AdminPrueba2026' })));
        assert.equal(r.status, 500);
    });
    test('cambiar contraseña: falla el hash', async () => {
        const e = await admin.post('/api/usuarios', { username: 'defe1' });
        const c = crearCliente(t.base, { rotar: true });
        await c.post('/api/auth/login', { username: 'defe1', password: e.cuerpo.passwordTemporal });
        const r = await conStub(t.app.locals.auth.servicio, 'hashear', async () => { throw new Error('x'); },
            mudo(() => c.post('/api/auth/password', { passwordActual: e.cuerpo.passwordTemporal, passwordNueva: 'NuevaClave2026' })));
        assert.equal(r.status, 500);
    });
    test('resetear contraseña: falla el hash', async () => {
        const e = await admin.post('/api/usuarios', { username: 'defe2' });
        const r = await conStub(t.app.locals.auth.servicio, 'hashear', async () => { throw new Error('x'); },
            mudo(() => admin.post(`/api/usuarios/${e.cuerpo.usuario.id}/reset-password`)));
        assert.equal(r.status, 500);
    });
    test('verificar pago: Datafast responde 500', async () => {
        const { id, ck } = await pagada();
        t.datafast.estado.fallarPago = true;
        const r = await mudo(() => crearCliente(t.base).get(`/api/payment/verificar?orderId=${id}&resourcePath=/v1/checkouts/${ck}/payment`))();
        t.datafast.estado.fallarPago = false;
        assert.equal(r.status, 500);
    });
    test('verificar pago: resourcePath rechazado por el servicio -> 400', async () => {
        const { id, ck } = await pagada();
        const ds = require('../src/core/services/datafastService');
        const r = await conStub(ds, 'verificarPago', async () => { throw Object.assign(new Error('x'), { codigo: 'RESOURCE_PATH_INVALIDO' }); },
            () => crearCliente(t.base).get(`/api/payment/verificar?orderId=${id}&resourcePath=/v1/checkouts/${ck}/payment`));
        assert.equal(r.status, 400);
    });
    test('anular: condición de carrera (otro la reservó entre la lectura y la reserva) -> 409', async () => {
        const { id } = await pagada();
        const store = require('../src/features/payment-link/orderStore');
        const r = await conStub(store, 'reservarAnulacion', () => false, () => admin.post('/api/payment/anular', { orderId: id }));
        assert.equal(r.status, 409);
    });
    test('anular: falla al confirmar en base de datos -> 500 y queda "anulando"', async () => {
        const { id } = await pagada();
        const store = require('../src/features/payment-link/orderStore');
        const r = await conStub(store, 'confirmarAnulacion', () => { throw new Error('db'); }, mudo(() => admin.post('/api/payment/anular', { orderId: id })));
        assert.equal(r.status, 500);
        assert.equal(store.obtenerOrden(id).estado, 'anulando');
    });
});

describe('usuarios: códigos de error del store', () => {
    test('ULTIMO_ADMIN y código desconocido se traducen a 409 / 400', async () => {
        const e = await admin.post('/api/usuarios', { username: 'defe3' });
        const us = t.app.locals.auth.usuarios;
        const r1 = await conStub(us, 'cambiarRol', () => ({ ok: false, codigo: 'ULTIMO_ADMIN' }),
            () => admin.patch(`/api/usuarios/${e.cuerpo.usuario.id}/rol`, { rol: 'empleado', confirmar: true }));
        assert.equal(r1.status, 409);
        const r2 = await conStub(us, 'cambiarActivo', () => ({ ok: false, codigo: 'RARO' }),
            () => admin.patch(`/api/usuarios/${e.cuerpo.usuario.id}/activo`, { activo: false }));
        assert.equal(r2.status, 400);
    });
});

describe('catálogo: errores que no son de clave duplicada se propagan', () => {
    test('crearSitio / crearServicio relanzan errores desconocidos y el controller los traduce a 400', () => {
        const store = require('../src/features/catalog/catalogStore');
        assert.throws(() => store.crearSitio({ clave: {}, nombre: 'x' }));
        const s = store.crearSitio({ clave: 'defensivo', nombre: 'D' }).sitio;
        assert.throws(() => store.crearServicio(s.id, { clave: {}, nombre: 'x', precio: '1.00', tipoCobro: 'unico' }));
    });
    test('el controller responde 400 genérico ante un código que no conoce', async () => {
        const store = require('../src/features/catalog/catalogStore');
        const r = await conStub(store, 'crearSitio', () => ({ ok: false, codigo: 'RARO' }),
            () => admin.post('/api/catalogo/sitios', { clave: 'raro', nombre: 'Raro' }));
        assert.equal(r.status, 400);
    });
});

describe('sesión de un usuario que ya no existe o fue desactivado', () => {
    test('queda invalidada de inmediato', async () => {
        const u = await admin.post('/api/usuarios', { username: 'defe4' });
        const c = crearCliente(t.base, { rotar: true });
        await c.post('/api/auth/login', { username: 'defe4', password: u.cuerpo.passwordTemporal });
        const { getDb } = require('../src/core/services/database');
        getDb().prepare('DELETE FROM admin_users WHERE username = ?').run('defe4');
        assert.equal((await c.get('/api/auth/sesion')).status, 401);
    });
});

describe('clientes: datos incompletos', () => {
    test('registrarDesdeCheckout tolera campos vacíos y completa los que faltan', () => {
        const store = require('../src/features/customers/customerStore');
        const id = store.registrarDesdeCheckout({ identificacion: 'xx1', nombre: 'A', apellido: 'B', email: undefined, telefono: '', direccion: '' });
        assert.ok(id);
        assert.equal(store.registrarDesdeCheckout({ identificacion: 'xx1', nombre: 'A', apellido: 'B', email: 'a@b.c', telefono: '0999999999', direccion: 'Calle' }), id);
        const c = store.obtener(id);
        assert.equal(c.telefono, '0999999999');
        assert.equal(c.direccion, 'Calle');
        assert.equal(store.obtener(99999999), null);
        assert.equal(store.actualizar(99999999, {}).ok, false);
        const u = t.app.locals.auth.usuarios.crear({ username: 'sin-creador', passwordHash: 'x' });
        assert.equal(u.creadoPor, null);
    });
});

describe('modulos.js: error sin stack', () => {
    test('se registra con err.message', () => {
        const ruta = require.resolve('../src/features/customers');
        const original = require.cache[ruta].exports.montar;
        require.cache[ruta].exports.montar = () => { const e = new Error('sin pila'); e.stack = undefined; throw e; };
        const e1 = console.error, e2 = console.log; console.error = () => {}; console.log = () => {};
        const estado = require('../src/modulos').montarModulos(require('express')());
        console.error = e1; console.log = e2;
        require.cache[ruta].exports.montar = original;
        assert.equal(estado.customers, 'caido');
    });
});