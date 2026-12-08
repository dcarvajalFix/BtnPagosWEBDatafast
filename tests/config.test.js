/*
  CONFIGURACIÓN Y ARRANQUE: variables de entorno, modo producción, CORS y
  aislamiento de módulos (si uno cae, los demás siguen).
*/
const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const { arrancar, crearCliente, CLIENTE_VALIDO } = require('./helpers/entorno');

const RAIZ = path.resolve(__dirname, '..');

// Este archivo arranca el servidor dos veces (producción y prueba): el proceso se cierra
// UNA vez, cuando terminó TODO. Cerrar al final de cada grupo mataba los grupos siguientes.
after(() => setTimeout(() => process.exit(0), 50));
const ENV_OK = {
    ADMIN_API_KEY: 'k', SESSION_SECRET: 's', DATAFAST_URL: 'http://x', DATAFAST_ENTITY_ID: 'e',
    DATAFAST_BEARER_TOKEN: 't', DATAFAST_MID: 'm', DATAFAST_TID: 'd',
};

/** Carga config/env.js en un proceso aparte con exactamente estas variables. */
function cargarConfig(vars, expr = 'JSON.stringify(require("./src/core/config/env"))') {
    // Se anula dotenv a propósito: la prueba no debe leer el .env real del proyecto.
    const r = spawnSync(process.execPath, ['-e', `require('dotenv').config = () => ({}); console.log(${expr})`], {
        cwd: RAIZ,
        env: { PATH: process.env.PATH, NODE_V8_COVERAGE: process.env.NODE_V8_COVERAGE, DOTENV_CONFIG_QUIET: 'true', ...vars },
        encoding: 'utf8',
    });
    return r;
}

describe('config/env.js (fail-fast)', () => {
    test('con todo lo obligatorio carga y aplica valores por defecto', () => {
        const r = cargarConfig(ENV_OK);
        assert.equal(r.status, 0, r.stderr);
        const c = JSON.parse(r.stdout);
        assert.equal(c.port, 3000);
        assert.equal(c.orderTtlMinutes, 30);
        assert.equal(c.datafast.nombreComercio, 'FixGroup');
        assert.equal(c.datafast.testMode, true); // fuera de producción, por defecto TRUE
        assert.deepEqual(c.allowedOrigins, []);
    });
    for (const faltante of Object.keys(ENV_OK)) {
        test(`falta ${faltante} -> el proceso NO arranca`, () => {
            const sin = { ...ENV_OK }; delete sin[faltante];
            const r = cargarConfig(sin);
            assert.notEqual(r.status, 0);
            assert.match(r.stderr, new RegExp(faltante));
        });
    }
    test('variable obligatoria en blanco también falla', () => {
        assert.notEqual(cargarConfig({ ...ENV_OK, ADMIN_API_KEY: '   ' }).status, 0);
    });
    test('producción: testMode por defecto FALSE; "1" y "true" lo activan; otro valor lo apaga', () => {
        const prod = { ...ENV_OK, NODE_ENV: 'production' };
        assert.equal(JSON.parse(cargarConfig(prod).stdout).datafast.testMode, false);
        assert.equal(JSON.parse(cargarConfig({ ...prod, DATAFAST_TEST_MODE: '1' }).stdout).datafast.testMode, true);
        assert.equal(JSON.parse(cargarConfig({ ...prod, DATAFAST_TEST_MODE: 'true' }).stdout).datafast.testMode, true);
        assert.equal(JSON.parse(cargarConfig({ ...prod, DATAFAST_TEST_MODE: 'no' }).stdout).datafast.testMode, false);
        assert.equal(JSON.parse(cargarConfig({ ...prod, DATAFAST_TEST_MODE: '  ' }).stdout).datafast.testMode, false);
    });
    test('PORT, TTL y orígenes se leen y limpian', () => {
        const c = JSON.parse(cargarConfig({ ...ENV_OK, PORT: '8080', ORDER_TTL_MINUTES: '45', ALLOWED_ORIGINS: ' https://a.com , ,https://b.com ' }).stdout);
        assert.equal(c.port, 8080);
        assert.equal(c.orderTtlMinutes, 45);
        assert.deepEqual(c.allowedOrigins, ['https://a.com', 'https://b.com']);
    });
});

describe('database.js', () => {
    // Todo ocurre en un proceso hijo con better-sqlite3 y fs FALSOS: la prueba nunca abre
    // ni crea la base real del proyecto (data/fixbtn.sqlite), exista o no esa carpeta.
    const SCRIPT = `
        const fs = require('fs');
        const carpetasCreadas = [];
        fs.existsSync = () => false;
        fs.mkdirSync = (ruta) => { carpetasCreadas.push(ruta); };
        const ruta = require.resolve('better-sqlite3');
        require.cache[ruta] = { id: ruta, filename: ruta, loaded: true, exports: function BaseFalsa(archivo) { this.archivo = archivo; this.pragma = () => {}; } };
        const d = require('./src/core/services/database');
        JSON.stringify({ ruta: d.DB_PATH, carpetasCreadas, abrio: d.getDb().archivo });
    `;
    test('sin DB_PATH usa data/fixbtn.sqlite dentro del proyecto y crea la carpeta si falta', () => {
        const r = cargarConfig({ ...ENV_OK }, `eval(${JSON.stringify(SCRIPT)})`);
        assert.equal(r.status, 0, r.stderr);
        const x = JSON.parse(r.stdout);
        assert.ok(x.ruta.endsWith(path.join('data', 'fixbtn.sqlite')));
        assert.deepEqual(x.carpetasCreadas, [path.dirname(x.ruta)]);
        assert.equal(x.abrio, x.ruta);
    });
    test('con DB_PATH usa esa ruta exacta', () => {
        const r = cargarConfig({ ...ENV_OK, DB_PATH: path.join(RAIZ, 'otra', 'x.sqlite') }, `eval(${JSON.stringify(SCRIPT)})`);
        assert.equal(JSON.parse(r.stdout).ruta, path.join(RAIZ, 'otra', 'x.sqlite'));
    });
});

describe('producción + CORS (servidor completo)', () => {
    let t;
    before(async () => {
        t = await arrancar({ NODE_ENV: 'production', DATAFAST_TEST_MODE: '', ALLOWED_ORIGINS: 'https://otro-sitio.com' });
    });
    test('en producción NO se envía testMode a Datafast (ni vacío)', async () => {
        const c = crearCliente(t.base);
        const orden = await c.post('/api/payment/crear-link', { monto: 5 }, { cabeceras: { 'x-api-key': process.env.ADMIN_API_KEY } });
        const antes = t.datafast.estado.solicitudes.length;
        await crearCliente(t.base).post('/api/payment/crear-checkout', { orderId: orden.cuerpo.orderId, cliente: CLIENTE_VALIDO });
        const cuerpo = t.datafast.estado.solicitudes[antes].cuerpo;
        assert.equal(new URLSearchParams(cuerpo).has('testMode'), false);
        assert.ok(!cuerpo.includes('testMode'));
    });
    test('en producción la anulación tampoco envía testMode', async () => {
        const c = crearCliente(t.base);
        const o = await c.post('/api/payment/crear-link', { monto: 5 }, { cabeceras: { 'x-api-key': process.env.ADMIN_API_KEY } });
        const ck = (await crearCliente(t.base).post('/api/payment/crear-checkout', { orderId: o.cuerpo.orderId, cliente: CLIENTE_VALIDO })).cuerpo.checkoutId;
        await crearCliente(t.base).get(`/api/payment/verificar?orderId=${o.cuerpo.orderId}&resourcePath=/v1/checkouts/${ck}/payment`);
        const antes = t.datafast.estado.solicitudes.length;
        const r = await c.post('/api/payment/anular', { orderId: o.cuerpo.orderId }, { cabeceras: { 'x-api-key': process.env.ADMIN_API_KEY } });
        assert.equal(r.status, 200);
        assert.ok(!t.datafast.estado.solicitudes[antes].cuerpo.includes('testMode'));
    });
    test('la cookie de sesión es Secure en producción', async () => {
        const c = crearCliente(t.base);
        const r = await c.post('/api/auth/login', { username: 'admin', password: 'AdminPrueba2026' }, { cabeceras: { 'X-Forwarded-Proto': 'https' } });
        assert.equal(r.status, 200);
        assert.match(r.cabeceras.getSetCookie()[0], /Secure/i);
    });
    test('CORS: permite el origen configurado y no otros', async () => {
        const c = crearCliente(t.base);
        const bien = await c.get('/health', { cabeceras: { Origin: 'https://otro-sitio.com' } });
        assert.equal(bien.cabeceras.get('access-control-allow-origin'), 'https://otro-sitio.com');
        const mal = await c.get('/health', { cabeceras: { Origin: 'https://evil.com' } });
        assert.equal(mal.cabeceras.get('access-control-allow-origin'), null);
    });
});

describe('aislamiento de módulos', () => {
    let t, express, montarModulos;
    before(async () => {
        t = await arrancar();
        express = require('express');
        ({ montarModulos } = require('../src/modulos'));
    });
    const silencio = (fn) => { const e = console.error, l = console.log; console.error = () => {}; console.log = () => {}; try { return fn(); } finally { console.error = e; console.log = l; } };

    test('sin bus de eventos cae auditoría; sin auth caen los que dependen de ella; el pago sigue', () => {
        const app = express();
        const estado = silencio(() => montarModulos(app));
        assert.equal(estado.audit, 'caido');
        assert.equal(estado.auth, 'ok');
        assert.equal(estado['payment-link'], 'ok');
        // Un módulo que lance al montar no tumba a los siguientes.
        const ruta = require.resolve('../src/features/catalog');
        const original = require.cache[ruta].exports.montar;
        require.cache[ruta].exports.montar = () => { throw new Error('catálogo roto'); };
        const app2 = express();
        app2.locals.eventos = t.app.locals.eventos;
        const estado2 = silencio(() => montarModulos(app2));
        require.cache[ruta].exports.montar = original;
        assert.equal(estado2.catalog, 'caido');
        assert.equal(estado2.customers, 'ok');
        assert.equal(estado2['payment-link'], 'ok');
        assert.equal(app2.locals.estadoModulos.catalog, 'caido');
    });

    test('payment-link SIN auth: solo acepta API key (como antes) y el pago público sigue', async () => {
        const app = express();
        app.use(express.json());
        require('../src/features/payment-link').montar(app);
        const srv = app.listen(0, '127.0.0.1');
        await new Promise((r) => srv.once('listening', r));
        const base = `http://127.0.0.1:${srv.address().port}`;
        const sin = await fetch(base + '/api/payment/crear-link', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"monto":5}' });
        assert.equal(sin.status, 401);
        const con = await fetch(base + '/api/payment/crear-link', { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': process.env.ADMIN_API_KEY }, body: '{"monto":5}' });
        assert.equal(con.status, 201);
        // sin módulo auth tampoco hay catálogo: monto libre funciona, servicioId da 503
        const cat = await fetch(base + '/api/payment/crear-link', { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': process.env.ADMIN_API_KEY }, body: '{"servicioId":1}' });
        assert.equal(cat.status, 503);
        const pag = await fetch(base + '/pagar/' + 'a'.repeat(32));
        assert.equal(pag.status, 200);
        const res = await fetch(base + '/resultado/' + 'a'.repeat(32));
        assert.equal(res.status, 200);
        srv.close();
    });

    test('admin-panel sin módulo audit no ofrece /actividad', async () => {
        const app = express();
        app.use(require('express-session')({ secret: 'x', resave: false, saveUninitialized: false }));
        app.locals.auth = t.app.locals.auth;
        silencio(() => require('../src/features/admin-panel').montar(app));
        const srv = app.listen(0, '127.0.0.1');
        await new Promise((r) => srv.once('listening', r));
        const r = await fetch(`http://127.0.0.1:${srv.address().port}/api/admin/actividad`);
        assert.equal(r.status, 404);
        srv.close();
    });

    test('los módulos con dependencia exigen auth/eventos y lo dicen', () => {
        const vacio = () => ({ locals: {}, use() {}, get() {} });
        for (const m of ['catalog', 'customers', 'user-management', 'admin-panel']) {
            assert.throws(() => require(`../src/features/${m}`).montar(vacio()), /auth/);
        }
        assert.throws(() => require('../src/features/audit').montar(vacio()), /bus de eventos/);
    });
});