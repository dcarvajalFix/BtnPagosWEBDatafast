/*
  FLUJO DE PAGO (integración, caja blanca)
  -----------------------------------------
  Recorre cada decisión de paymentLinkController, orderStore y las rutas
  contra un Datafast falso.
*/
const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const { arrancar, crearCliente, CLIENTE_VALIDO } = require('./helpers/entorno');

let t, admin, empleado, publico, orderStore;
const KEY = { 'x-api-key': 'clave-de-prueba-0123456789' };

before(async () => {
    t = await arrancar();
    orderStore = require('../src/features/payment-link/orderStore');
    admin = crearCliente(t.base, { rotar: true });
    assert.equal((await admin.post('/api/auth/login', { username: 'admin', password: 'AdminPrueba2026' })).status, 200);

    // empleado creado desde la API, con contraseña ya cambiada
    const nuevo = await admin.post('/api/usuarios', { username: 'ana' });
    empleado = crearCliente(t.base, { rotar: true });
    await empleado.post('/api/auth/login', { username: 'ana', password: nuevo.cuerpo.passwordTemporal });
    await empleado.post('/api/auth/password', { passwordActual: nuevo.cuerpo.passwordTemporal, passwordNueva: 'ClaveNueva2026' });

    // Cada llamada pública sale con una IP nueva para no chocar con el límite de intentos.
    publico = {
        get: (...a) => crearCliente(t.base).get(...a),
        post: (...a) => crearCliente(t.base).post(...a),
    };
});
after(() => t.cerrar());

async function nuevaOrden(monto = '10') {
    const r = await crearCliente(t.base).post('/api/payment/crear-link', { monto }, { cabeceras: KEY });
    return r.cuerpo.orderId;
}
async function ordenConCheckout() {
    const id = await nuevaOrden();
    const r = await publico.post('/api/payment/crear-checkout', { orderId: id, cliente: CLIENTE_VALIDO });
    assert.equal(r.status, 200);
    return { id, checkoutId: r.cuerpo.checkoutId };
}
async function ordenPagada() {
    const { id, checkoutId } = await ordenConCheckout();
    t.datafast.estado.codigoPago = '000.100.112';
    const r = await publico.get(`/api/payment/verificar?orderId=${id}&resourcePath=/v1/checkouts/${checkoutId}/payment`);
    assert.equal(r.status, 200);
    return id;
}

describe('crear-link', () => {
    test('sin credenciales -> 401', async () => {
        assert.equal((await publico.post('/api/payment/crear-link', { monto: 5 })).status, 401);
    });
    test('API key inválida -> 401; válida -> 201', async () => {
        assert.equal((await publico.post('/api/payment/crear-link', { monto: 5 }, { cabeceras: { 'x-api-key': 'mala' } })).status, 401);
        assert.equal((await publico.post('/api/payment/crear-link', { monto: 5 }, { cabeceras: { 'x-api-key': '' } })).status, 401);
        const r = await publico.post('/api/payment/crear-link', { monto: 5 }, { cabeceras: KEY });
        assert.equal(r.status, 201);
    });
    test('empleado con sesión puede; monto con 2 decimales; link absoluto', async () => {
        const r = await empleado.post('/api/payment/crear-link', { monto: '12.5', descripcion: 'Prueba', ttlMinutos: 60 });
        assert.equal(r.status, 201);
        assert.equal(r.cuerpo.monto, '12.50');
        assert.match(r.cuerpo.link, /\/pagar\/[a-f0-9]{32}$/);
    });
    test('datos inválidos -> 400', async () => {
        assert.equal((await admin.post('/api/payment/crear-link', { monto: -3 })).status, 400);
        assert.equal((await admin.post('/api/payment/crear-link', {})).status, 400);
    });
    test('límite de intentos internos (60) responde 429', async () => {
        const solo = crearCliente(t.base);
        let ultimo;
        for (let i = 0; i < 62; i += 1) ultimo = await solo.post('/api/payment/crear-link', { monto: 1 }, { cabeceras: KEY });
        assert.equal(ultimo.status, 429);
    });
});

describe('crear-link desde el catálogo', () => {
    let servicioId, recurrenteId, sitioId;
    before(async () => {
        const s = await admin.post('/api/catalogo/sitios', { clave: 'fixgym', nombre: 'FixGym' });
        sitioId = s.cuerpo.sitio.id;
        const a = await admin.post(`/api/catalogo/sitios/${sitioId}/servicios`, { clave: 'dia', nombre: 'Pase de un día', precio: 4.5, tipoCobro: 'unico', caducidadLinkMin: 120 });
        servicioId = a.cuerpo.servicio.id;
        const b = await admin.post(`/api/catalogo/sitios/${sitioId}/servicios`, { clave: 'mes', nombre: 'Mensual', precio: 30, tipoCobro: 'recurrente', periodicidad: 'mensual' });
        recurrenteId = b.cuerpo.servicio.id;
    });

    test('el precio sale del servidor, no del navegador', async () => {
        const r = await empleado.post('/api/payment/crear-link', { servicioId });
        assert.equal(r.status, 201);
        assert.equal(r.cuerpo.monto, '4.50');
        const o = orderStore.obtenerOrden(r.cuerpo.orderId);
        assert.equal(o.descripcion, 'Pase de un día');
        assert.equal(o.sitioNombre, 'FixGym');
        // caducidad heredada del servicio (120 min)
        assert.ok(Math.abs((o.expiraEn - o.creadoEn) - 120 * 60000) < 2000);
    });
    test('un monto escondido en el body junto al servicio se ignora', async () => {
        const r = await empleado.post('/api/payment/crear-link', { servicioId, monto: '0.01', descripcion: 'regalado' });
        assert.equal(r.cuerpo.monto, '4.50');
        assert.equal(orderStore.obtenerOrden(r.cuerpo.orderId).descripcion, 'Pase de un día');
    });
    test('ttlMinutos explícito manda sobre el del servicio', async () => {
        const r = await empleado.post('/api/payment/crear-link', { servicioId, ttlMinutos: 15 });
        const o = orderStore.obtenerOrden(r.cuerpo.orderId);
        assert.ok(Math.abs((o.expiraEn - o.creadoEn) - 15 * 60000) < 2000);
    });
    test('servicio inexistente 404, recurrente 409, desactivado 409', async () => {
        assert.equal((await admin.post('/api/payment/crear-link', { servicioId: 99999 })).status, 404);
        assert.equal((await admin.post('/api/payment/crear-link', { servicioId: recurrenteId })).status, 409);
        await admin.patch(`/api/catalogo/servicios/${servicioId}/activo`, { activo: false });
        assert.equal((await admin.post('/api/payment/crear-link', { servicioId })).status, 409);
        await admin.patch(`/api/catalogo/servicios/${servicioId}/activo`, { activo: true });
        await admin.patch(`/api/catalogo/sitios/${sitioId}/activo`, { activo: false });
        assert.equal((await admin.post('/api/payment/crear-link', { servicioId })).status, 409);
        await admin.patch(`/api/catalogo/sitios/${sitioId}/activo`, { activo: true });
    });
    test('si el módulo catálogo no está, responde 503 y el monto libre sigue', async () => {
        const guardado = t.app.locals.catalogo;
        t.app.locals.catalogo = undefined;
        assert.equal((await admin.post('/api/payment/crear-link', { servicioId })).status, 503);
        assert.equal((await admin.post('/api/payment/crear-link', { monto: 3 })).status, 201);
        t.app.locals.catalogo = guardado;
    });
});

describe('orden pública', () => {
    test('formato de id inválido y orden inexistente -> 404', async () => {
        assert.equal((await publico.get('/api/payment/orden/' + 'f'.repeat(32))).status, 404);
    });
    test('orden pendiente devuelve solo monto, moneda y descripción', async () => {
        const id = await nuevaOrden('7');
        const r = await publico.get('/api/payment/orden/' + id);
        assert.equal(r.status, 200);
        assert.deepEqual(Object.keys(r.cuerpo).sort(), ['descripcion', 'moneda', 'monto', 'ok', 'orderId']);
    });
    test('orden vencida -> 410 (y queda expirada)', async () => {
        const r = await admin.post('/api/payment/crear-link', { monto: 2 });
        const { getDb } = require('../src/core/services/database');
        getDb().prepare('UPDATE orders SET expira_en = ? WHERE order_id = ?').run(Date.now() - 1000, r.cuerpo.orderId);
        assert.equal((await publico.get('/api/payment/orden/' + r.cuerpo.orderId)).status, 410);
        assert.equal(orderStore.obtenerOrden(r.cuerpo.orderId).estado, 'expirado');
    });
    test('orden pagada -> 409', async () => {
        const id = await ordenPagada();
        assert.equal((await publico.get('/api/payment/orden/' + id)).status, 409);
    });
});

describe('crear-checkout', () => {
    test('datos inválidos -> 400', async () => {
        assert.equal((await publico.post('/api/payment/crear-checkout', { orderId: 'x', cliente: {} })).status, 400);
    });
    test('orden inexistente -> 404', async () => {
        assert.equal((await publico.post('/api/payment/crear-checkout', { orderId: 'a'.repeat(32), cliente: CLIENTE_VALIDO })).status, 404);
    });
    test('camino feliz: payload a Datafast usa el monto de la orden, no el del navegador', async () => {
        const id = await nuevaOrden('25');
        const antes = t.datafast.estado.solicitudes.length;
        const visitante = crearCliente(t.base);
        const r = await visitante.post('/api/payment/crear-checkout', { orderId: id, monto: '0.01', cliente: CLIENTE_VALIDO });
        assert.equal(r.status, 200);
        assert.match(r.cuerpo.checkoutId, /^CHK/);
        const enviado = new URLSearchParams(t.datafast.estado.solicitudes[antes].cuerpo);
        assert.equal(enviado.get('amount'), '25.00');
        assert.equal(enviado.get('customer.ip'), visitante.ip);
        assert.equal(enviado.get('merchantTransactionId').startsWith('fixbtn_' + id), true);
        assert.equal(orderStore.obtenerOrden(id).estado, 'checkout_creado');
        // el cliente quedó registrado y ligado a la orden
        assert.ok(orderStore.obtenerOrden(id).clienteId > 0);
    });
    test('segunda llamada sobre la misma orden -> 409', async () => {
        const { id } = await ordenConCheckout();
        const r = await publico.post('/api/payment/crear-checkout', { orderId: id, cliente: CLIENTE_VALIDO });
        assert.equal(r.status, 409);
    });
    test('Datafast responde sin id -> 502 y la orden sigue pendiente', async () => {
        const id = await nuevaOrden();
        t.datafast.estado.sinCheckoutId = true;
        const orig = console.error; console.error = () => {};
        const r = await publico.post('/api/payment/crear-checkout', { orderId: id, cliente: CLIENTE_VALIDO });
        console.error = orig;
        t.datafast.estado.sinCheckoutId = false;
        assert.equal(r.status, 502);
        assert.equal(orderStore.obtenerOrden(id).estado, 'pendiente');
    });
    test('Datafast cae (500) -> 500 genérico con errorId', async () => {
        const id = await nuevaOrden();
        t.datafast.estado.fallarCheckout = true;
        const orig = console.error; console.error = () => {};
        const r = await publico.post('/api/payment/crear-checkout', { orderId: id, cliente: CLIENTE_VALIDO });
        console.error = orig;
        t.datafast.estado.fallarCheckout = false;
        assert.equal(r.status, 500);
        assert.ok(r.cuerpo.errorId);
    });
    test('si falla el registro del cliente, el pago sigue (resiliencia)', async () => {
        const id = await nuevaOrden();
        const guardado = t.app.locals.clientes;
        t.app.locals.clientes = { registrarDesdeCheckout() { throw new Error('boom'); } };
        const orig = console.error; console.error = () => {};
        const r = await publico.post('/api/payment/crear-checkout', { orderId: id, cliente: CLIENTE_VALIDO });
        console.error = orig;
        t.app.locals.clientes = guardado;
        assert.equal(r.status, 200);
    });
    test('sin módulo clientes el pago también sigue', async () => {
        const id = await nuevaOrden();
        const guardado = t.app.locals.clientes;
        t.app.locals.clientes = undefined;
        const r = await publico.post('/api/payment/crear-checkout', { orderId: id, cliente: CLIENTE_VALIDO });
        t.app.locals.clientes = guardado;
        assert.equal(r.status, 200);
    });
    test('cédula vacía devuelve id nulo y no liga cliente', async () => {
        const id = await nuevaOrden();
        const guardado = t.app.locals.clientes;
        t.app.locals.clientes = { registrarDesdeCheckout: () => null };
        await publico.post('/api/payment/crear-checkout', { orderId: id, cliente: CLIENTE_VALIDO });
        t.app.locals.clientes = guardado;
        assert.equal(orderStore.obtenerOrden(id).clienteId, null);
    });
    test('límite de intentos públicos (20) responde 429', async () => {
        const solo = crearCliente(t.base);
        let ultimo;
        for (let i = 0; i < 22; i += 1) ultimo = await solo.get('/api/payment/orden/' + 'a'.repeat(32));
        assert.equal(ultimo.status, 429);
    });
});

describe('verificar', () => {
    const ruta = (id, ck) => `/api/payment/verificar?orderId=${id}&resourcePath=${encodeURIComponent(`/v1/checkouts/${ck}/payment`)}`;

    test('parámetros inválidos -> 400', async () => {
        assert.equal((await publico.get('/api/payment/verificar')).status, 400);
        assert.equal((await publico.get('/api/payment/verificar?orderId=zz&resourcePath=/x')).status, 400);
    });
    test('orden inexistente o sin checkout -> 404', async () => {
        assert.equal((await publico.get(ruta('c'.repeat(32), 'X'))).status, 404);
        const sinCheckout = await nuevaOrden();
        assert.equal((await publico.get(ruta(sinCheckout, 'X'))).status, 404);
    });
    test('resourcePath de OTRA orden -> 403 (anti IDOR)', async () => {
        const a = await ordenConCheckout();
        const b = await ordenConCheckout();
        assert.equal((await publico.get(ruta(a.id, b.checkoutId))).status, 403);
    });
    test('resourcePath con formato roto pero que pasa el esquema -> 400', async () => {
        const a = await ordenConCheckout();
        const r = await publico.get(`/api/payment/verificar?orderId=${a.id}&resourcePath=${encodeURIComponent(`/v1/checkouts/${a.checkoutId}/payment/../x`)}`);
        assert.ok([400, 403].includes(r.status));
    });
    test('pago aprobado -> orden pagada', async () => {
        const a = await ordenConCheckout();
        t.datafast.estado.codigoPago = '000.100.112';
        const r = await publico.get(ruta(a.id, a.checkoutId));
        assert.equal(r.status, 200);
        assert.equal(r.cuerpo.ok, true);
        assert.equal(orderStore.obtenerOrden(a.id).estado, 'pagado');
    });
    test('pago rechazado -> orden rechazada', async () => {
        const a = await ordenConCheckout();
        t.datafast.estado.codigoPago = '800.100.152';
        const r = await publico.get(ruta(a.id, a.checkoutId));
        assert.equal(r.cuerpo.ok, false);
        assert.equal(orderStore.obtenerOrden(a.id).estado, 'rechazado');
        t.datafast.estado.codigoPago = '000.100.112';
    });
    test('recargar la página de resultado no revierte una anulación', async () => {
        const id = await ordenPagada();
        assert.equal((await admin.post('/api/payment/anular', { orderId: id })).status, 200);
        const o = orderStore.obtenerOrden(id);
        const r = await publico.get(ruta(id, o.checkoutId));
        assert.equal(r.status, 200);
        assert.equal(orderStore.obtenerOrden(id).estado, 'anulado');
    });
});

describe('anular', () => {
    test('exige permiso: empleado 403, sin sesión 401', async () => {
        const id = await ordenPagada();
        assert.equal((await empleado.post('/api/payment/anular', { orderId: id })).status, 403);
        assert.equal((await publico.post('/api/payment/anular', { orderId: id })).status, 401);
    });
    test('orderId inválido -> 400; inexistente -> 404', async () => {
        assert.equal((await admin.post('/api/payment/anular', { orderId: 'x' })).status, 400);
        assert.equal((await admin.post('/api/payment/anular', { orderId: 'd'.repeat(32) })).status, 404);
    });
    test('orden no pagada -> 409', async () => {
        const id = await nuevaOrden();
        assert.equal((await admin.post('/api/payment/anular', { orderId: id })).status, 409);
    });
    test('camino feliz, y segunda anulación -> 409; la API key también puede', async () => {
        const id = await ordenPagada();
        const r = await admin.post('/api/payment/anular', { orderId: id });
        assert.equal(r.status, 200);
        assert.equal(r.cuerpo.referencia, '000123');
        assert.equal(r.cuerpo.autorizacion, '654321');
        const o = orderStore.obtenerOrden(id);
        assert.equal(o.estado, 'anulado');
        assert.equal(o.anuladoPor, 'admin');
        assert.equal((await admin.post('/api/payment/anular', { orderId: id })).status, 409);

        const id2 = await ordenPagada();
        const r2 = await publico.post('/api/payment/anular', { orderId: id2 }, { cabeceras: KEY });
        assert.equal(r2.status, 200);
        assert.equal(orderStore.obtenerOrden(id2).anuladoPor, 'api-key');
    });
    test('anulación en curso -> 409', async () => {
        const id = await ordenPagada();
        orderStore.reservarAnulacion(id, 'mt-x');
        const r = await admin.post('/api/payment/anular', { orderId: id });
        assert.equal(r.status, 409);
        assert.match(r.cuerpo.mensaje, /en curso/);
    });
    test('Datafast rechaza (código conocido y desconocido) -> 422 y la orden vuelve a pagada', async () => {
        for (const [codigo, texto] of [['700.400.200', /ya fue anulada/], ['700.300.700', /ya no puede anularse/], ['100.100.100', /100\.100\.100/]]) {
            const id = await ordenPagada();
            t.datafast.estado.codigoAnulacion = codigo;
            t.datafast.estado.statusAnulacion = 400;
            const r = await admin.post('/api/payment/anular', { orderId: id });
            assert.equal(r.status, 422);
            assert.match(r.cuerpo.mensaje, texto);
            assert.equal(orderStore.obtenerOrden(id).estado, 'pagado');
        }
        t.datafast.estado.codigoAnulacion = '000.100.112';
        t.datafast.estado.statusAnulacion = 200;
    });
    test('respuesta sin código -> 422 "desconocido"', async () => {
        const id = await ordenPagada();
        t.datafast.estado.codigoAnulacion = undefined;
        t.datafast.estado.statusAnulacion = 400;
        const r = await admin.post('/api/payment/anular', { orderId: id });
        assert.equal(r.status, 422);
        assert.equal(r.cuerpo.codigo, null);
        t.datafast.estado.codigoAnulacion = '000.100.112';
        t.datafast.estado.statusAnulacion = 200;
    });
    test('caída de red: resultado incierto, la orden queda en "anulando"', async () => {
        const id = await ordenPagada();
        t.datafast.estado.caidaAnulacion = true;
        const orig = console.error; console.error = () => {};
        const r = await admin.post('/api/payment/anular', { orderId: id });
        console.error = orig;
        t.datafast.estado.caidaAnulacion = false;
        assert.equal(r.status, 500);
        assert.equal(orderStore.obtenerOrden(id).estado, 'anulando');
    });
    test('paymentId con formato inválido libera la reserva (400)', async () => {
        const id = await ordenPagada();
        const { getDb } = require('../src/core/services/database');
        getDb().prepare("UPDATE orders SET payment_id = 'a/b' WHERE order_id = ?").run(id);
        const r = await admin.post('/api/payment/anular', { orderId: id });
        assert.equal(r.status, 400);
        assert.equal(orderStore.obtenerOrden(id).estado, 'pagado');
    });
    test('pagado pero sin paymentId -> 409', async () => {
        const id = await ordenPagada();
        const { getDb } = require('../src/core/services/database');
        getDb().prepare('UPDATE orders SET payment_id = NULL WHERE order_id = ?').run(id);
        assert.equal((await admin.post('/api/payment/anular', { orderId: id })).status, 409);
    });
    test('doble clic simultáneo: solo una reserva gana (atomicidad)', async () => {
        const id = await ordenPagada();
        assert.equal(orderStore.reservarAnulacion(id, 'a'), true);
        assert.equal(orderStore.reservarAnulacion(id, 'b'), false);
    });
});

describe('orderStore (funciones sueltas)', () => {
    test('asociarCheckoutId sobre una orden inexistente -> null', () => {
        assert.equal(orderStore.asociarCheckoutId('nope', 'x'), null);
    });
    test('buscarPorCheckoutId', async () => {
        const a = await ordenConCheckout();
        assert.equal(orderStore.buscarPorCheckoutId(a.checkoutId).orderId, a.id);
        assert.equal(orderStore.buscarPorCheckoutId('no-existe'), null);
    });
    test('obtenerOrden inexistente -> null; confirmarAnulacion sin datos opcionales', async () => {
        assert.equal(orderStore.obtenerOrden('nope'), null);
        const id = await ordenPagada();
        orderStore.reservarAnulacion(id, 'm');
        const o = orderStore.confirmarAnulacion(id, {});
        assert.equal(o.estado, 'anulado');
        assert.equal(o.anuladoPor, null);
    });
    test('listarOrdenes: filtros y paginación', async () => {
        const todas = orderStore.listarOrdenes();
        assert.ok(todas.total > 5);
        assert.equal(orderStore.listarOrdenes({ estado: 'pagado' }).ordenes.every((o) => o.estado === 'pagado'), true);
        assert.equal(orderStore.listarOrdenes({ porPagina: 2, pagina: 2 }).ordenes.length, 2);
        assert.equal(orderStore.listarOrdenes({ clienteId: 999999 }).total, 0);
        assert.equal(orderStore.listarOrdenes({ servicioId: 999999 }).total, 0);
    });
});