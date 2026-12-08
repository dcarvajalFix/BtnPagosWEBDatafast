/*
  ENTORNO DE PRUEBAS
  -------------------
  Cada archivo de prueba corre en su propio proceso (node --test), así que
  cada uno arranca con:
    - una base SQLite temporal propia (nada toca tu base real),
    - un "Datafast falso" local (nunca se llama al Datafast real),
    - el servidor real de src/index.js en un puerto libre.

  IMPORTANTE: arrancar() debe llamarse ANTES de hacer require() de cualquier
  archivo de src/, porque la configuración se lee una sola vez al cargar.
*/

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

/* ------------------------------ Datafast falso ------------------------------ */

function crearDatafastFalso() {
    const estado = {
        solicitudes: [],          // todo lo que recibió, para inspeccionarlo
        codigoPago: '000.100.112', // resultado de GET /payment
        codigoAnulacion: '000.100.112',
        statusAnulacion: 200,
        sinCheckoutId: false,
        fallarCheckout: false,
        caidaAnulacion: false,
        fallarPago: false,
        contador: 0,
    };

    const server = http.createServer((req, res) => {
        let cuerpo = '';
        req.on('data', (c) => { cuerpo += c; });
        req.on('end', () => {
            estado.solicitudes.push({ metodo: req.method, url: req.url, cabeceras: req.headers, cuerpo });
            const responder = (status, objeto) => {
                res.writeHead(status, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify(objeto));
            };

            if (req.method === 'POST' && req.url === '/v1/checkouts') {
                if (estado.fallarCheckout) return responder(500, { result: { code: '800.900.300' } });
                estado.contador += 1;
                if (estado.sinCheckoutId) return responder(200, { result: { code: '200.300.404' } });
                return responder(200, { id: `CHK${estado.contador}.uat01-vm-tx01`, result: { code: '000.200.100' } });
            }
            if (req.method === 'GET' && /^\/v1\/checkouts\/[^/]+\/payment/.test(req.url)) {
                if (estado.fallarPago) return responder(500, {});
                return responder(200, { id: 'PAY.123', result: { code: estado.codigoPago }, amount: '10.00' });
            }
            if (req.method === 'POST' && req.url.startsWith('/v1/payments/')) {
                if (estado.caidaAnulacion) { req.socket.destroy(); return; }
                return responder(estado.statusAnulacion, {
                    id: 'REF.456',
                    result: { code: estado.codigoAnulacion },
                    resultDetails: { ReferenceNbr: '000123', AuthCode: '654321' },
                });
            }
            responder(404, {});
        });
    });

    return new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
        resolve({ estado, server, url: `http://127.0.0.1:${server.address().port}` });
    }));
}

/* ------------------------------ Arranque ------------------------------ */

async function arrancar(extraEnv = {}) {

    // Las pruebas nunca deben leer el .env real del proyecto (tiene credenciales de verdad).
    require('dotenv').config = () => ({});

    const datafast = await crearDatafastFalso();
    const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), 'fixbtn-test-'));

    Object.assign(process.env, {
        NODE_ENV: 'test',
        PORT: String(20000 + Math.floor(Math.random() * 20000)),
        ADMIN_API_KEY: 'clave-de-prueba-0123456789',
        SESSION_SECRET: 'secreto-de-prueba-0123456789',
        ADMIN_USERNAME: 'admin',
        ADMIN_PASSWORD: 'AdminPrueba2026',
        DATAFAST_URL: datafast.url,
        DATAFAST_ENTITY_ID: 'entidad-prueba',
        DATAFAST_BEARER_TOKEN: 'token-prueba',
        DATAFAST_MID: '1000000505',
        DATAFAST_TID: 'PD100406',
        DATAFAST_TEST_MODE: 'TRUE',
        DB_PATH: path.join(carpeta, 'prueba.sqlite'),
        ALLOWED_ORIGINS: '',
        DATAFAST_NOMBRE_COMERCIO: 'FixGroupPrueba',
        ORDER_TTL_MINUTES: '30',
        ...extraEnv,
    });

    const app = require('../../src/index.js');
    const servidor = app.listen(0, '127.0.0.1');
    await new Promise((r) => servidor.once('listening', r));
    const base = `http://127.0.0.1:${servidor.address().port}`;

    // Esperar a que se siembre el administrador inicial (bcrypt es asíncrono).
    const userStore = require('../../src/features/auth/userStore');
    for (let i = 0; i < 100 && userStore.contar() === 0; i += 1) {
        await new Promise((r) => setTimeout(r, 50));
    }

    return { app, base, datafast, carpeta, cerrar: () => setTimeout(() => process.exit(0), 50) };
}

/* ------------------------------ Cliente HTTP ------------------------------ */

let ipSecuencia = 10;

/** Cliente con su propia cookie y su propia IP (para no compartir límites de intentos). */
function nuevaIp() {
    ipSecuencia += 1;
    return `10.${Math.floor(ipSecuencia / 62500) % 250}.${Math.floor(ipSecuencia / 250) % 250}.${ipSecuencia % 250}`;
}

function crearCliente(base, { ip, rotar = false } = {}) {
    let cookie = '';
    let miIp = ip || nuevaIp();

    async function pedir(metodo, ruta, { json, form, cabeceras = {}, texto } = {}) {
        if (rotar) miIp = nuevaIp(); // cada petición sale con IP distinta: no choca con los límites de intentos
        const opciones = { method: metodo, redirect: 'manual', headers: { 'X-Forwarded-For': miIp, ...cabeceras } };
        if (cookie) opciones.headers.Cookie = cookie;
        if (json !== undefined) {
            opciones.headers['Content-Type'] = 'application/json';
            opciones.body = JSON.stringify(json);
        } else if (texto !== undefined) {
            opciones.headers['Content-Type'] = 'application/json';
            opciones.body = texto;
        } else if (form) {
            opciones.headers['Content-Type'] = 'application/x-www-form-urlencoded';
            opciones.body = new URLSearchParams(form).toString();
        }
        const r = await fetch(base + ruta, opciones);
        const setCookie = r.headers.getSetCookie ? r.headers.getSetCookie() : [];
        for (const c of setCookie) {
            const par = c.split(';')[0];
            if (/=\s*$/.test(par) || /Expires=Thu, 01 Jan 1970/i.test(c)) cookie = '';
            else cookie = par;
        }
        const tipo = r.headers.get('content-type') || '';
        const cuerpo = tipo.includes('json') ? await r.json() : await r.text();
        return { status: r.status, cuerpo, cabeceras: r.headers };
    }

    return {
        get ip() { return miIp; },
        get: (ruta, o) => pedir('GET', ruta, o),
        post: (ruta, json, o) => pedir('POST', ruta, { json, ...o }),
        put: (ruta, json, o) => pedir('PUT', ruta, { json, ...o }),
        patch: (ruta, json, o) => pedir('PATCH', ruta, { json, ...o }),
        delete: (ruta, o) => pedir('DELETE', ruta, o),
        crudo: pedir,
        get cookie() { return cookie; },
        set cookie(v) { cookie = v; },
    };
}

const CLIENTE_VALIDO = {
    nombre: 'Juan', segundoNombre: 'Carlos', apellido: 'Pérez', email: 'Juan@Correo.com',
    telefono: '0991234567', identificacion: '1712345678', direccion: 'Av. Siempre Viva 123', pais: 'EC',
};

module.exports = { arrancar, crearCliente, CLIENTE_VALIDO };