/*
  PRUEBAS UNITARIAS (caja blanca)
  --------------------------------
  Funciones sueltas: cada rama (if / else / && / ||) tiene su caso.
*/
const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const { arrancar } = require('./helpers/entorno');

let t;
before(async () => { t = await arrancar(); });
after(() => t.cerrar());

describe('dispositivo.describirDispositivo', () => {
    let describirDispositivo; before(() => { ({ describirDispositivo } = require('../src/features/auth/dispositivo')); });
    const casos = [
        [undefined, 'Navegador desconocido'],
        ['', 'Navegador desconocido'],
        ['Mozilla/5.0 (Windows NT 10.0) Chrome/120 Safari/537 Edg/120', 'Edge en Windows'],
        ['Mozilla/5.0 (Windows NT 10.0) Chrome/120 OPR/100', 'Opera en Windows'],
        ['Mozilla/5.0 (Linux; Android 13) SamsungBrowser/22 Chrome/110', 'Samsung Internet en Android'],
        ['Mozilla/5.0 (X11; Linux x86_64; rv:120) Firefox/120', 'Firefox en Linux'],
        ['Mozilla/5.0 (iPhone; CPU iPhone OS 17) FxiOS/120', 'Firefox en iPhone'],
        ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) Chrome/120 Safari/537', 'Chrome en macOS'],
        ['Mozilla/5.0 (iPad; CPU OS 17) Version/17 Safari/604', 'Safari en iPad'],
        ['Mozilla/5.0 (X11; CrOS x86_64) Chrome/120', 'Chrome en ChromeOS'],
        ['Mozilla/5.0 (Macintosh; Intel Mac OS X) Safari/605', 'Navegador desconocido en macOS'],
        ['curl/8.0', 'Navegador desconocido'],
    ];
    for (const [ua, esperado] of casos) {
        test(String(ua).slice(0, 50), () => assert.equal(describirDispositivo(ua), esperado));
    }
});

describe('permisos', () => {
    let p; before(() => { (p = require('../src/features/auth/permisos')); });
    test('rolValido', () => {
        assert.equal(p.rolValido('admin'), true);
        assert.equal(p.rolValido('hacker'), false);
        assert.equal(p.rolValido(5), false);
        assert.equal(p.rolValido('__proto__'), false);
    });
    test('permisosDe / tienePermiso', () => {
        assert.deepEqual(p.permisosDe('nada'), []);
        assert.equal(p.permisosDe('empleado').length, 5);
        assert.equal(p.permisosDe('admin').length, 12);
        assert.equal(p.tienePermiso('empleado', 'pago:anular'), false);
        assert.equal(p.tienePermiso('admin', 'pago:anular'), true);
    });
    test('catalogo() es serializable y completo', () => {
        const c = p.catalogo();
        assert.ok(c.roles.admin.permisos.every((x) => x.etiqueta));
    });
});

describe('validadores de pago', () => {
    let v; before(() => { (v = require('../src/core/validators/paymentValidators')); });
    const monto = (x) => v.crearLinkSchema.safeParse({ monto: x });

    test('monto válido string y número, con 2 decimales', () => {
        assert.equal(monto('10').data.monto, '10.00');
        assert.equal(monto(5.5).data.monto, '5.50');
        assert.equal(monto('0.01').data.monto, '0.01');
        assert.equal(monto(v.MONTO_MAXIMO).data.monto, '5000.00');
    });
    test('monto inválido', () => {
        for (const x of ['abc', 0, -1, '-5', Infinity, v.MONTO_MAXIMO + 0.01, '', null, undefined, {}]) {
            assert.equal(monto(x).success, false, `debió fallar: ${String(x)}`);
        }
    });
    test('moneda solo USD y descripción opcional', () => {
        assert.equal(v.crearLinkSchema.safeParse({ monto: 1, moneda: 'EUR' }).success, false);
        const ok = v.crearLinkSchema.parse({ monto: 1 });
        assert.equal(ok.moneda, 'USD');
        assert.equal(ok.descripcion, '');
    });
    test('verificarPagoSchema y crearCheckoutSchema', () => {
        const id = 'a'.repeat(32);
        assert.equal(v.verificarPagoSchema.safeParse({ orderId: id, resourcePath: '/x' }).success, true);
        assert.equal(v.verificarPagoSchema.safeParse({ orderId: 'zz', resourcePath: '/x' }).success, false);
        assert.equal(v.crearCheckoutSchema.safeParse({ orderId: id, cliente: {} }).success, false);
    });
    test('anularPagoSchema (validador heredado)', () => {
        assert.equal(v.anularPagoSchema.safeParse({ paymentId: 'abc.1', monto: 1, merchantTransactionId: '12345678' }).success, true);
        assert.equal(v.anularPagoSchema.safeParse({ paymentId: 'a/b', monto: 1, merchantTransactionId: '12345678' }).success, false);
    });
    test('validar(): éxito reemplaza body; fallo responde 400', () => {
        const mw = v.validar(v.crearLinkSchema);
        const req = { body: { monto: '3' } };
        let siguio = false;
        mw(req, {}, () => { siguio = true; });
        assert.equal(siguio, true);
        assert.equal(req.body.monto, '3.00');

        let salida;
        const res = { status(c) { this.c = c; return this; }, json(o) { salida = { c: this.c, o }; } };
        mw({ body: { monto: -1 } }, res, () => assert.fail('no debía seguir'));
        assert.equal(salida.c, 400);
        assert.equal(salida.o.errores[0].campo, 'monto');
    });
});

describe('crearLinkSchema (validarCrearLink)', () => {
    let validarCrearLink; before(() => { ({ validarCrearLink } = require('../src/features/payment-link/crearLinkSchema')); });
    const correr = (body) => {
        const req = { body };
        let estado = null;
        const res = { status(c) { estado = c; return this; }, json() {} };
        let sigue = false;
        validarCrearLink(req, res, () => { sigue = true; });
        return { sigue, estado, body: req.body };
    };
    test('monto libre con caducidad', () => assert.equal(correr({ monto: 5, ttlMinutos: 60 }).sigue, true));
    test('caducidad fuera de rango', () => {
        assert.equal(correr({ monto: 5, ttlMinutos: 4 }).estado, 400);
        assert.equal(correr({ monto: 5, ttlMinutos: 10081 }).estado, 400);
    });
    test('desde catálogo', () => assert.equal(correr({ servicioId: 3 }).sigue, true));
    test('catálogo: id inválido', () => assert.equal(correr({ servicioId: 'x' }).estado, 400));
    test('body ausente o no objeto cae al contrato de monto libre', () => {
        assert.equal(correr(undefined).estado, 400);
        assert.equal(correr('texto').estado, 400);
    });
});

describe('catalogSchemas', () => {
    let s; before(() => { (s = require('../src/features/catalog/catalogSchemas')); });
    const base = { clave: 'plan-mensual', nombre: 'Plan', precio: 10, tipoCobro: 'unico' };
    test('sitio: clave y url', () => {
        assert.equal(s.sitioCrearSchema.safeParse({ clave: 'fixgym', nombre: 'Fix' }).success, true);
        assert.equal(s.sitioCrearSchema.safeParse({ clave: 'FIX GYM', nombre: 'Fix' }).success, false);
        assert.equal(s.sitioCrearSchema.safeParse({ clave: 'ab', nombre: 'Fix' }).success, false);
        assert.equal(s.sitioCrearSchema.safeParse({ clave: 'fixgym', nombre: 'Fix', url: 'ftp://x' }).success, false);
        assert.equal(s.sitioCrearSchema.safeParse({ clave: 'fixgym', nombre: 'Fix', url: 'no es url' }).success, false);
        assert.equal(s.sitioCrearSchema.safeParse({ clave: 'fixgym', nombre: 'Fix', url: 'https://a.com' }).success, true);
        assert.equal(s.sitioCrearSchema.safeParse({ clave: 'Fixgym', nombre: 'Fix' }).data.clave, 'fixgym');
    });
    test('servicio único válido y con periodicidad/ciclos inválidos', () => {
        assert.equal(s.servicioCrearSchema.safeParse(base).success, true);
        assert.equal(s.servicioCrearSchema.safeParse({ ...base, periodicidad: 'mensual' }).success, false);
        assert.equal(s.servicioCrearSchema.safeParse({ ...base, ciclos: 3 }).success, false);
    });
    test('servicio recurrente', () => {
        const r = { ...base, tipoCobro: 'recurrente' };
        assert.equal(s.servicioCrearSchema.safeParse(r).success, false); // falta periodicidad
        assert.equal(s.servicioCrearSchema.safeParse({ ...r, periodicidad: 'mensual' }).success, true);
        assert.equal(s.servicioCrearSchema.safeParse({ ...r, periodicidad: 'mensual', ciclos: 6 }).success, true);
        assert.equal(s.servicioCrearSchema.safeParse({ ...r, periodicidad: 'mensual', ciclos: 1 }).success, false);
        assert.equal(s.servicioCrearSchema.safeParse({ ...r, periodicidad: 'mensual', ciclos: 61 }).success, false);
    });
    test('editar y activo', () => {
        assert.equal(s.servicioEditarSchema.safeParse({ nombre: 'X1', precio: 3 }).success, true);
        assert.equal(s.activoSchema.safeParse({ activo: 'si' }).success, false);
    });
});

describe('datafastService', () => {
    let d; before(() => { (d = require('../src/core/services/datafastService')); });
    test('pagoFueAprobado: cada rama', () => {
        assert.equal(d.pagoFueAprobado(null), false);
        assert.equal(d.pagoFueAprobado({}), false);
        assert.equal(d.pagoFueAprobado({ result: {} }), false);
        assert.equal(d.pagoFueAprobado({ result: { code: '000.000.000' } }), true);
        assert.equal(d.pagoFueAprobado({ result: { code: '000.100.112' } }), true);
        assert.equal(d.pagoFueAprobado({ result: { code: '000.100.212' } }), false);
        assert.equal(d.pagoFueAprobado({ result: { code: '800.100.152' } }), false);
    });
    test('extraerCheckoutIdDeRespuesta', () => {
        assert.equal(d.extraerCheckoutIdDeRespuesta(null), null);
        assert.equal(d.extraerCheckoutIdDeRespuesta({}), null);
        assert.equal(d.extraerCheckoutIdDeRespuesta({ id: 'X' }), 'X');
    });
    test('verificarPago rechaza formatos peligrosos antes de salir a la red', async () => {
        for (const mal of [undefined, 5, '/v1/checkouts/../x/payment', '/v1/checkouts/a/payment?x=1', 'http://evil/v1/checkouts/a/payment', '/v1/payments/a']) {
            await assert.rejects(() => d.verificarPago(mal), { codigo: 'RESOURCE_PATH_INVALIDO' });
        }
    });
    test('anularPago rechaza paymentId inválido', async () => {
        for (const mal of [undefined, '', 'a/b', '../x', 'a b']) {
            await assert.rejects(() => d.anularPago({ paymentId: mal, monto: '1.00', merchantTransactionId: 'm' }), { codigo: 'PAYMENT_ID_INVALIDO' });
        }
    });
    test('crearCheckout: payload completo, middleName opcional, testMode', async () => {
        const antes = t.datafast.estado.solicitudes.length;
        const cliente = { nombre: 'A', apellido: 'B', ip: '1.1.1.1', merchantCustomerId: 'm1', email: 'a@b.co', identificacion: '1712345678', telefono: '0999999999', direccion: 'Calle 1' };
        await d.crearCheckout({ monto: '10.00', moneda: 'USD', merchantTransactionId: 'mt1', descripcion: undefined, cliente });
        await d.crearCheckout({ monto: '10.00', moneda: 'USD', merchantTransactionId: 'mt2', descripcion: 'x'.repeat(400), cliente: { ...cliente, segundoNombre: 'Z', pais: 'PE' } });
        const [a, b] = t.datafast.estado.solicitudes.slice(antes).map((s) => new URLSearchParams(s.cuerpo));
        assert.equal(a.get('customer.middleName'), null);
        assert.equal(a.get('billing.country'), 'EC');
        assert.equal(a.get('cart.items[0].name'), 'Pago');
        assert.equal(a.get('testMode'), 'EXTERNAL');
        assert.equal(a.get('paymentType'), 'DB');
        assert.equal(b.get('customer.middleName'), 'Z');
        assert.equal(b.get('billing.country'), 'PE');
        assert.equal(b.get('cart.items[0].name').length, 255);
        assert.equal(a.get('customParameters[SHOPPER_VAL_BASEIMP]'), '10.00');
    });
});

describe('eventos', () => {
    let crearBus, auditar; before(() => { ({ crearBus, auditar } = require('../src/shared/eventos')); });
    test('bus: el error del listener no tumba el proceso', () => {
        const bus = crearBus();
        assert.doesNotThrow(() => bus.emit('error', new Error('x')));
    });
    test('auditar: sin bus no hace nada; con bus emite; actor opcional', () => {
        assert.doesNotThrow(() => auditar({ app: { locals: {} } }, 'a'));
        const bus = crearBus();
        const recibidos = [];
        bus.on('auditar', (e) => recibidos.push(e));
        auditar({ app: { locals: { eventos: bus } }, actor: { nombre: 'ana' }, ip: '1.2.3.4' }, 'x', { k: 1 });
        auditar({ app: { locals: { eventos: bus } } }, 'y');
        assert.deepEqual(recibidos[0], { actor: 'ana', accion: 'x', detalle: { k: 1 }, ip: '1.2.3.4' });
        assert.deepEqual(recibidos[1], { actor: null, accion: 'y', detalle: null, ip: null });
    });
    test('auditar nunca lanza aunque req esté roto', () => {
        const orig = console.error; console.error = () => {};
        assert.doesNotThrow(() => auditar(null, 'x'));
        console.error = orig;
    });
});

describe('errorHandler y apiKeyAuth', () => {
    let errorHandler; before(() => { (errorHandler = require('../src/core/middleware/errorHandler')); });
    let apiKey; before(() => { (apiKey = require('../src/core/middleware/apiKeyAuth')); });
    const res = () => ({ status(c) { this.c = c; return this; }, json(o) { this.o = o; } });

    test('errorHandler: genérico al cliente, status propio o 500', () => {
        const orig = console.error; console.error = () => {};
        const r1 = res(); errorHandler(new Error('secreto interno'), { method: 'GET', originalUrl: '/x' }, r1);
        const r2 = res(); errorHandler(Object.assign(new Error('x'), { status: 400, response: { data: 'd' } }), { method: 'GET', originalUrl: '/x' }, r2);
        console.error = orig;
        assert.equal(r1.c, 500);
        assert.equal(r2.c, 400);
        assert.ok(!JSON.stringify(r1.o).includes('secreto'));
        assert.match(r1.o.errorId, /^[0-9a-f]{8}$/);
    });
    test('apiKeyAuth: sin key, key mala, key buena', () => {
        const r1 = res(); apiKey({ header: () => undefined }, r1, () => assert.fail());
        const r2 = res(); apiKey({ header: () => 'mala' }, r2, () => assert.fail());
        assert.equal(r1.c, 401); assert.equal(r2.c, 401);
        let sigue = false; apiKey({ header: () => process.env.ADMIN_API_KEY }, res(), () => { sigue = true; });
        assert.equal(sigue, true);
    });
});