/*
  BOTÓN DE PAGO POR REDIRECCIÓN (integración)
  --------------------------------------------
  /comprar/<sitio>/<servicio>: crea una orden nueva con el precio del
  catálogo y redirige al checkout. Cubre cada decisión de botonController,
  limiteComprar y catalogStore.resolverPorClaves.
*/
const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const { arrancar, crearCliente } = require('./helpers/entorno');

let t, admin, orderStore, store;
const visitante = () => crearCliente(t.base);

before(async () => {
    t = await arrancar();
    orderStore = require('../src/features/payment-link/orderStore');
    store = require('../src/features/catalog/catalogStore');
    admin = crearCliente(t.base, { rotar: true });
    assert.equal((await admin.post('/api/auth/login', { username: 'admin', password: 'AdminPrueba2026' })).status, 200);

    const sitio = await admin.post('/api/catalogo/sitios', { clave: 'mi-sitio', nombre: 'Mi Sitio', url: 'https://mi.sitio' });
    const id = sitio.cuerpo.sitio.id;
    const unico = await admin.post(`/api/catalogo/sitios/${id}/servicios`, { clave: 'curso', nombre: 'Curso', precio: 19.5, tipoCobro: 'unico', caducidadLinkMin: 60 });
    assert.equal(unico.status, 201);
    await admin.post(`/api/catalogo/sitios/${id}/servicios`, { clave: 'libro', nombre: 'Libro', precio: 5, tipoCobro: 'unico' });
    await admin.post(`/api/catalogo/sitios/${id}/servicios`, { clave: 'plan', nombre: 'Plan', precio: 9, tipoCobro: 'recurrente', periodicidad: 'mensual' });
    t.ids = { sitio: id, curso: unico.cuerpo.servicio.id };
});
after(() => t.cerrar());

describe('GET /comprar/:sitio/:servicio', () => {
    test('crea una orden nueva con el precio del catálogo y redirige al checkout', async () => {
        const r = await visitante().get('/comprar/mi-sitio/curso');
        assert.equal(r.status, 302);
        assert.equal(r.cabeceras.get('cache-control'), 'no-store');
        const m = r.cabeceras.get('location').match(/^\/pagar\/(.+)$/);
        assert.ok(m);
        const orden = orderStore.obtenerOrden(m[1]);
        assert.equal(orden.monto, '19.50');
        assert.equal(orden.descripcion, 'Curso');
        assert.equal(orden.creadoPor, 'boton:mi-sitio/curso');
        assert.equal(orden.estado, 'pendiente');
        assert.ok(Math.abs(orden.expiraEn - Date.now() - 60 * 60 * 1000) < 60 * 1000, 'usa la caducidad del servicio');
    });

    test('sin caducidad propia usa la del sistema (30 min)', async () => {
        const r = await visitante().get('/comprar/mi-sitio/libro');
        const orden = orderStore.obtenerOrden(r.cabeceras.get('location').split('/').pop());
        assert.ok(Math.abs(orden.expiraEn - Date.now() - 30 * 60 * 1000) < 60 * 1000);
    });

    test('cada visita crea una orden distinta', async () => {
        const a = await visitante().get('/comprar/mi-sitio/libro');
        const b = await visitante().get('/comprar/mi-sitio/libro');
        assert.notEqual(a.cabeceras.get('location'), b.cabeceras.get('location'));
    });

    test('el enlace creado se puede pagar: /api/payment/orden responde con el monto', async () => {
        const r = await visitante().get('/comprar/mi-sitio/curso');
        const o = await visitante().get('/api/payment/orden/' + r.cabeceras.get('location').split('/').pop());
        assert.equal(o.status, 200);
        assert.equal(o.cuerpo.monto, '19.50');
    });

    test('HEAD no crea órdenes', async () => {
        const antes = require('../src/core/services/database').getDb().prepare('SELECT COUNT(*) n FROM orders').get().n;
        const r = await visitante().crudo('HEAD', '/comprar/mi-sitio/curso');
        assert.equal(r.status, 204);
        const despues = require('../src/core/services/database').getDb().prepare('SELECT COUNT(*) n FROM orders').get().n;
        assert.equal(despues, antes);
    });

    test('sitio o servicio inexistente -> 404 con página genérica', async () => {
        for (const ruta of ['/comprar/nada/curso', '/comprar/mi-sitio/nada']) {
            const r = await visitante().get(ruta);
            assert.equal(r.status, 404);
            assert.match(r.cuerpo, /no está disponible/);
        }
    });

    test('servicio recurrente -> 409', async () => {
        assert.equal((await visitante().get('/comprar/mi-sitio/plan')).status, 409);
    });

    test('servicio o sitio desactivado -> 409 y al reactivar vuelve a funcionar', async () => {
        await admin.patch(`/api/catalogo/servicios/${t.ids.curso}/activo`, { activo: false });
        assert.equal((await visitante().get('/comprar/mi-sitio/curso')).status, 409);
        await admin.patch(`/api/catalogo/servicios/${t.ids.curso}/activo`, { activo: true });
        await admin.patch(`/api/catalogo/sitios/${t.ids.sitio}/activo`, { activo: false });
        assert.equal((await visitante().get('/comprar/mi-sitio/curso')).status, 409);
        await admin.patch(`/api/catalogo/sitios/${t.ids.sitio}/activo`, { activo: true });
        assert.equal((await visitante().get('/comprar/mi-sitio/curso')).status, 302);
    });

    test('un cambio de precio en el catálogo se refleja en la siguiente compra', async () => {
        await admin.put(`/api/catalogo/servicios/${t.ids.curso}`, { nombre: 'Curso', precio: 25, caducidadLinkMin: 60 });
        const r = await visitante().get('/comprar/mi-sitio/curso');
        assert.equal(orderStore.obtenerOrden(r.cabeceras.get('location').split('/').pop()).monto, '25.00');
    });

    test('catálogo no disponible -> 503', async () => {
        const guardado = t.app.locals.catalogo;
        delete t.app.locals.catalogo;
        try {
            assert.equal((await visitante().get('/comprar/mi-sitio/curso')).status, 503);
        } finally {
            t.app.locals.catalogo = guardado;
        }
    });

    test('límite por IP: tras 15 intentos responde 429 con la página genérica', async () => {
        const c = crearCliente(t.base);
        let ultimo;
        for (let i = 0; i < 16; i += 1) ultimo = await c.get('/comprar/mi-sitio/libro');
        assert.equal(ultimo.status, 429);
        assert.match(ultimo.cuerpo, /no está disponible/);
    });
});

describe('resolverPorClaves y archivos públicos', () => {
    test('devuelve el servicio con el nombre del sitio, o el error correspondiente', () => {
        const ok = store.resolverPorClaves('mi-sitio', 'libro');
        assert.equal(ok.ok, true);
        assert.equal(ok.servicio.sitioNombre, 'Mi Sitio');
        assert.equal(store.resolverPorClaves('x', 'y').estado, 404);
        assert.equal(store.resolverPorClaves('mi-sitio', 'plan').estado, 409);
    });
    test('robots.txt impide indexar las rutas de pago', async () => {
        const r = await visitante().get('/robots.txt');
        assert.equal(r.status, 200);
        assert.match(r.cuerpo, /Disallow: \/comprar\//);
    });
});