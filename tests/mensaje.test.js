/*
  MENSAJE DE COBRO (public/js/mensajeCobro.js) y datos que lo alimentan
  ----------------------------------------------------------------------
*/
const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const { arrancar, crearCliente } = require('./helpers/entorno');
const MensajeCobro = require('../public/js/mensajeCobro');

// 8 dic 2026, 10:09 en Ecuador (UTC-5) = 15:09 UTC
const CREADO = Date.UTC(2026, 11, 8, 15, 9);
const EXPIRA = CREADO + 30 * 60 * 1000;
const base = { motivo: 'Curso de Excel básico', monto: '19.5', modalidad: { tipo: 'unico' }, creadoEn: CREADO, expiraEn: EXPIRA, link: 'https://pagos.fixgroup.net/pagar/abc' };

describe('MensajeCobro', () => {
    test('pago único: todas las líneas, fechas completas y hora con a. m./p. m.', () => {
        const m = MensajeCobro.construir(base);
        assert.equal(m, [
            '¡Hola! Aquí está tu link de cobro 💳',
            '',
            '*Motivo:* Curso de Excel básico',
            '*Valor:* $19.50 (IVA incluido)',
            '*Modalidad:* Pago único',
            '',
            '⏳ Link generado el 8 de diciembre de 2026 a las 10:09 a. m.',
            'Tienes hasta el 8 de diciembre de 2026 a las 10:39 a. m. para pagar; después de esa hora el link caduca y habrá que solicitar uno nuevo.',
            '',
            'Paga aquí:',
            'https://pagos.fixgroup.net/pagar/abc',
            '',
            'Pago seguro con tarjeta de crédito o débito, procesado por Datafast.',
            '¿Dudas? Escríbenos a info@fixgroup.net',
        ].join('\n'));
    });

    test('sin motivo no aparece la línea Motivo; modalidad ausente = pago único', () => {
        const m = MensajeCobro.construir({ ...base, motivo: '   ', modalidad: undefined });
        assert.ok(!m.includes('Motivo'));
        assert.match(m, /\*Modalidad:\* Pago único/);
        assert.ok(!MensajeCobro.construir({ ...base, motivo: undefined }).includes('Motivo'));
    });

    test('recurrente con y sin número de cobros', () => {
        const fijo = MensajeCobro.construir({ ...base, modalidad: { tipo: 'recurrente', ciclos: 6 } });
        assert.match(fijo, /\*Valor:\* \$19\.50 por cada cobro \(IVA incluido\)/);
        assert.match(fijo, /\*Modalidad:\* Pago recurrente mensual · 6 cobros/);
        const abierto = MensajeCobro.construir({ ...base, modalidad: { tipo: 'recurrente', ciclos: null } });
        assert.match(abierto, /se cobra cada mes hasta que lo canceles/);
    });

    test('fechas: tarde, mediodía, medianoche, y cruce de día', () => {
        assert.equal(MensajeCobro.fechaHora(Date.UTC(2026, 0, 5, 17, 5)), '5 de enero de 2026 a las 12:05 p. m.');
        assert.equal(MensajeCobro.fechaHora(Date.UTC(2026, 0, 5, 5, 0)), '5 de enero de 2026 a las 12:00 a. m.');
        assert.equal(MensajeCobro.fechaHora(Date.UTC(2026, 5, 1, 2, 30)), '31 de mayo de 2026 a las 9:30 p. m.');
    });
});

describe('crear-link devuelve lo necesario para el mensaje', () => {
    let t, admin;
    before(async () => {
        t = await arrancar();
        admin = crearCliente(t.base, { rotar: true });
        await admin.post('/api/auth/login', { username: 'admin', password: 'AdminPrueba2026' });
    });
    after(() => t.cerrar());

    test('monto libre: motivo, creadoEn y modalidad única', async () => {
        const r = await admin.post('/api/payment/crear-link', { monto: 7, descripcion: 'Soporte' });
        assert.equal(r.status, 201);
        assert.equal(r.cuerpo.descripcion, 'Soporte');
        assert.ok(Math.abs(r.cuerpo.creadoEn - Date.now()) < 5000);
        assert.deepEqual(r.cuerpo.modalidad, { tipo: 'unico', ciclos: null });
    });

    test('desde el catálogo: el motivo es el nombre del servicio', async () => {
        const s = await admin.post('/api/catalogo/sitios', { clave: 'sitio-m', nombre: 'Sitio M' });
        const v = await admin.post(`/api/catalogo/sitios/${s.cuerpo.sitio.id}/servicios`, { clave: 'curso', nombre: 'Curso M', precio: 12, tipoCobro: 'unico' });
        const r = await admin.post('/api/payment/crear-link', { servicioId: v.cuerpo.servicio.id });
        assert.equal(r.cuerpo.descripcion, 'Curso M');
        assert.deepEqual(r.cuerpo.modalidad, { tipo: 'unico', ciclos: null });
    });
});