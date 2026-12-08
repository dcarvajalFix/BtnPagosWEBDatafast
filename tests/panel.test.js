/*
  PANEL: autenticación, sesiones, usuarios, catálogo, clientes, actividad y páginas.
*/
const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const { arrancar, crearCliente, CLIENTE_VALIDO } = require('./helpers/entorno');

let t, admin, userStore, sessionStore;
const PASS = 'AdminPrueba2026';

before(async () => {
    t = await arrancar();
    userStore = require('../src/features/auth/userStore');
    sessionStore = t.app.locals.auth.sesiones;
    admin = crearCliente(t.base, { rotar: true });
    assert.equal((await admin.post('/api/auth/login', { username: 'admin', password: PASS })).status, 200);
});
after(() => t.cerrar());

/** Crea un empleado con la contraseña ya cambiada y devuelve su cliente logueado. */
async function empleadoNuevo(username) {
    const r = await admin.post('/api/usuarios', { username });
    const c = crearCliente(t.base, { rotar: true });
    await c.post('/api/auth/login', { username, password: r.cuerpo.passwordTemporal });
    const cambio = await c.post('/api/auth/password', { passwordActual: r.cuerpo.passwordTemporal, passwordNueva: 'ClaveNueva2026' });
    assert.equal(cambio.status, 200);
    return { c, id: r.cuerpo.usuario.id, username };
}

describe('login / logout / sesión', () => {
    test('datos faltantes -> 400', async () => {
        const c = crearCliente(t.base);
        assert.equal((await c.post('/api/auth/login', {})).status, 400);
    });
    test('usuario inexistente, clave mala y usuario inactivo dan el MISMO 401', async () => {
        const c = crearCliente(t.base);
        const a = await c.post('/api/auth/login', { username: 'nadie', password: 'xxxxxxxxxx1' });
        const b = await c.post('/api/auth/login', { username: 'admin', password: 'incorrecta123' });
        const e = await empleadoNuevo('inactivo1');
        await admin.patch(`/api/usuarios/${e.id}/activo`, { activo: false });
        const d = await c.post('/api/auth/login', { username: 'inactivo1', password: 'ClaveNueva2026' });
        for (const r of [a, b, d]) assert.equal(r.status, 401);
        assert.equal(a.cuerpo.mensaje, b.cuerpo.mensaje);
        assert.equal(b.cuerpo.mensaje, d.cuerpo.mensaje);
    });
    test('login ok -> cookie httpOnly, datos de sesión; /sesion y logout', async () => {
        const c = crearCliente(t.base);
        const r = await c.post('/api/auth/login', { username: 'ADMIN', password: PASS }, { cabeceras: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/120 Safari/537' } });
        assert.equal(r.status, 200);
        assert.equal(r.cuerpo.rol, 'admin');
        assert.match(r.cabeceras.getSetCookie()[0], /HttpOnly/i);
        const s = await c.get('/api/auth/sesion');
        assert.equal(s.cuerpo.username, 'admin');
        const lista = await c.get('/api/auth/sesiones');
        assert.equal(lista.cuerpo.sesiones.find((x) => x.actual).navegador, 'Chrome en Windows');
        assert.equal((await c.post('/api/auth/logout')).status, 200);
        assert.equal((await c.get('/api/auth/sesion')).status, 401);
    });
    test('logout sin sesión también responde ok', async () => {
        assert.equal((await crearCliente(t.base).post('/api/auth/logout')).status, 200);
    });
    test('límite de login: 10 intentos y luego 429', async () => {
        const c = crearCliente(t.base);
        let ultimo;
        for (let i = 0; i < 12; i += 1) ultimo = await c.post('/api/auth/login', { username: 'x', password: 'y' });
        assert.equal(ultimo.status, 429);
    });
    test('CSRF: Origin ajeno en POST -> 403; Origin propio y sin Origin pasan', async () => {
        const e = await empleadoNuevo('csrf1');
        const ajeno = await e.c.post('/api/auth/sesiones/cerrar-otras', {}, { cabeceras: { Origin: 'https://evil.example' } });
        assert.equal(ajeno.status, 403);
        const roto = await e.c.post('/api/auth/sesiones/cerrar-otras', {}, { cabeceras: { Origin: 'no es url' } });
        assert.equal(roto.status, 403);
        const propio = await e.c.post('/api/auth/sesiones/cerrar-otras', {}, { cabeceras: { Origin: t.base } });
        assert.equal(propio.status, 200);
    });
});

describe('cambio de contraseña', () => {
    test('usuario nuevo debe cambiarla antes de usar el sistema', async () => {
        const r = await admin.post('/api/usuarios', { username: 'pendiente1' });
        const c = crearCliente(t.base);
        await c.post('/api/auth/login', { username: 'pendiente1', password: r.cuerpo.passwordTemporal });
        const bloqueado = await c.get('/api/auth/sesiones');
        assert.equal(bloqueado.status, 403);
        assert.equal(bloqueado.cuerpo.codigo, 'CAMBIAR_PASSWORD');
        assert.equal((await c.get('/api/auth/sesion')).cuerpo.debeCambiarPassword, true);
        // las páginas protegidas redirigen a /cuenta/password
        const pag = await c.get('/panel');
        assert.equal(pag.status, 302);
        assert.equal(pag.cabeceras.get('location'), '/cuenta/password');
        assert.equal((await c.get('/cuenta/password')).status, 200);
    });
    test('validaciones: vacío, actual incorrecta, política, igual a la actual', async () => {
        const e = await empleadoNuevo('clave1');
        assert.equal((await e.c.post('/api/auth/password', {})).status, 400);
        assert.equal((await e.c.post('/api/auth/password', { passwordActual: 'mala', passwordNueva: 'OtraClave2026' })).status, 400);
        for (const mala of ['corta1', 'sololetrasaaaaaaa', '1234567890123', 'a1' + 'x'.repeat(80)]) {
            const r = await e.c.post('/api/auth/password', { passwordActual: 'ClaveNueva2026', passwordNueva: mala });
            assert.equal(r.status, 400, mala);
        }
        const igual = await e.c.post('/api/auth/password', { passwordActual: 'ClaveNueva2026', passwordNueva: 'ClaveNueva2026' });
        assert.equal(igual.status, 400);
        assert.match(igual.cuerpo.mensaje, /distinta/);
    });
    test('cambio exitoso cierra las OTRAS sesiones', async () => {
        const e = await empleadoNuevo('clave2');
        const otro = crearCliente(t.base);
        await otro.post('/api/auth/login', { username: 'clave2', password: 'ClaveNueva2026' });
        assert.equal((await otro.get('/api/auth/sesion')).status, 200);
        const r = await e.c.post('/api/auth/password', { passwordActual: 'ClaveNueva2026', passwordNueva: 'TercerClave2026' });
        assert.equal(r.status, 200);
        assert.equal((await otro.get('/api/auth/sesion')).status, 401);
        assert.equal((await e.c.get('/api/auth/sesion')).status, 200);
    });
    test('si el usuario ya no existe, el cambio falla limpio', async () => {
        const e = await empleadoNuevo('clave3');
        const { getDb } = require('../src/core/services/database');
        getDb().pragma('foreign_keys = OFF');
        const fila = getDb().prepare('SELECT id FROM admin_users WHERE username = ?').get('clave3');
        // el hash desaparece: simulamos obtenerHashPorId -> null
        const original = userStore.obtenerHashPorId;
        userStore.obtenerHashPorId = () => null;
        const r = await e.c.post('/api/auth/password', { passwordActual: 'ClaveNueva2026', passwordNueva: 'OtraClave2026' });
        userStore.obtenerHashPorId = original;
        getDb().pragma('foreign_keys = ON');
        assert.ok(fila);
        assert.equal(r.status, 400);
    });
});

describe('mis sesiones', () => {
    test('listar, cerrar una ajena, cerrar la actual (400), cerrar inexistente (404), cerrar otras', async () => {
        const e = await empleadoNuevo('ses1');
        const b = crearCliente(t.base);
        await b.post('/api/auth/login', { username: 'ses1', password: 'ClaveNueva2026' });
        const lista = (await e.c.get('/api/auth/sesiones')).cuerpo.sesiones;
        assert.ok(lista.length >= 2);
        const actual = lista.find((s) => s.actual);
        const otra = lista.find((s) => !s.actual);
        assert.equal((await e.c.delete('/api/auth/sesiones/' + actual.id)).status, 400);
        assert.equal((await e.c.delete('/api/auth/sesiones/' + 'e'.repeat(32))).status, 404);
        assert.equal((await e.c.delete('/api/auth/sesiones/no-valido')).status, 404);
        assert.equal((await e.c.delete('/api/auth/sesiones/' + otra.id)).status, 200);
        const c2 = crearCliente(t.base);
        await c2.post('/api/auth/login', { username: 'ses1', password: 'ClaveNueva2026' });
        const r = await e.c.post('/api/auth/sesiones/cerrar-otras', {});
        assert.ok(r.cuerpo.cantidad >= 1);
    });
});

describe('sessionStore (unidad)', () => {
    test('get: inexistente, vencida (se borra), válida con cookie.expires', (_, hecho) => {
        const sid = 'sid-unidad-1';
        sessionStore.set(sid, { userId: null, cookie: { expires: new Date(Date.now() + 60000).toISOString() } }, () => {
            sessionStore.get(sid, (e, s) => {
                assert.equal(s.cookie.expires.length > 10, true);
                sessionStore.get('no-existe', (e2, s2) => {
                    assert.equal(s2, null);
                    sessionStore.set('vencida', { cookie: { expires: new Date(Date.now() - 1000).toISOString() } }, () => {
                        sessionStore.get('vencida', (e3, s3) => { assert.equal(s3, null); hecho(); });
                    });
                });
            });
        });
    });
    test('get sin cookie en los datos y con JSON corrupto', (_, hecho) => {
        sessionStore.set('sin-cookie', { userId: 1 }, () => {
            sessionStore.get('sin-cookie', (e, s) => {
                assert.equal(s.userId, 1);
                const { getDb } = require('../src/core/services/database');
                getDb().prepare('UPDATE sesiones SET data = ? WHERE id = ?').run('{corrupto', sessionStore.idPublico('sin-cookie'));
                sessionStore.get('sin-cookie', (err) => { assert.ok(err); hecho(); });
            });
        });
    });
    test('set/touch/destroy sin callback y con ttl por defecto; errores se reportan', (_, hecho) => {
        sessionStore.set('s-nocb', { userId: 1, meta: { ip: '1.1.1.1', navegador: 'X' } });
        sessionStore.touch('s-nocb', {});
        sessionStore.destroy('s-nocb');
        // forzar error de SQLite: el id debe ser serializable; pasamos datos circulares
        const circular = {}; circular.yo = circular;
        sessionStore.set('s-err', circular, (e) => {
            assert.ok(e);
            sessionStore.set('s-err', circular); // sin callback no lanza
            const original = sessionStore.sentencias.tocar.run;
            sessionStore.sentencias.tocar.run = () => { throw new Error('x'); };
            sessionStore.touch('s-x', {}, (e2) => {
                assert.ok(e2);
                sessionStore.touch('s-x', {});
                sessionStore.sentencias.tocar.run = original;
                const od = sessionStore.sentencias.borrar.run;
                sessionStore.sentencias.borrar.run = () => { throw new Error('x'); };
                sessionStore.destroy('s-x', (e3) => {
                    assert.ok(e3);
                    sessionStore.destroy('s-x');
                    sessionStore.sentencias.borrar.run = od;
                    hecho();
                });
            });
        });
    });
    test('purgar tolera errores; cerrar valida formato de id', () => {
        const op = sessionStore.sentencias.purgar.run;
        sessionStore.sentencias.purgar.run = () => { throw new Error('x'); };
        const orig = console.error; console.error = () => {};
        sessionStore.purgar();
        console.error = orig;
        sessionStore.sentencias.purgar.run = op;
        assert.equal(sessionStore.cerrar(1, 5), false);
        assert.equal(sessionStore.listarDeUsuario(999999).length, 0);
        assert.equal(sessionStore.listarDeUsuario(999999, 'sid').length, 0);
    });
    test('listarDeUsuario con valores nulos usa textos por defecto', () => {
        const { getDb } = require('../src/core/services/database');
        getDb().prepare("INSERT INTO sesiones (id, user_id, data, expires, creado_en, ultimo_uso) VALUES ('ffffffffffffffffffffffffffffffff', 77777, '{}', ?, 1, 1)").run(Date.now() + 60000);
        const [s] = sessionStore.listarDeUsuario(77777);
        assert.equal(s.navegador, 'Navegador desconocido');
        assert.equal(s.ip, '-');
    });
});

describe('gestión de usuarios (admin)', () => {
    test('empleado no accede (403); sin sesión 401', async () => {
        const e = await empleadoNuevo('sinpermiso');
        assert.equal((await e.c.get('/api/usuarios')).status, 403);
        assert.equal((await crearCliente(t.base).get('/api/usuarios')).status, 401);
    });
    test('listar, roles y crear (validación y duplicado)', async () => {
        const l = await admin.get('/api/usuarios');
        assert.equal(l.status, 200);
        assert.ok(l.cuerpo.usuarios.every((u) => u.password_hash === undefined));
        assert.equal((await admin.get('/api/usuarios/roles')).status, 200);
        assert.equal((await admin.post('/api/usuarios', { username: 'A B' })).status, 400);
        assert.equal((await admin.post('/api/usuarios', { username: 'dup1' })).status, 201);
        assert.equal((await admin.post('/api/usuarios', { username: 'DUP1' })).status, 409);
    });
    test('cambiar rol: validaciones, auto-cambio, último admin, éxito', async () => {
        const e = await empleadoNuevo('rol1');
        const yo = (await admin.get('/api/usuarios')).cuerpo.yo;
        assert.equal((await admin.patch(`/api/usuarios/${e.id}/rol`, { rol: 'admin' })).status, 400); // falta confirmar
        assert.equal((await admin.patch('/api/usuarios/abc/rol', { rol: 'admin', confirmar: true })).status, 400);
        assert.equal((await admin.patch(`/api/usuarios/${e.id}/rol`, { rol: 'dios', confirmar: true })).status, 400);
        assert.equal((await admin.patch(`/api/usuarios/${yo}/rol`, { rol: 'empleado', confirmar: true })).status, 400);
        assert.equal((await admin.patch('/api/usuarios/99999/rol', { rol: 'admin', confirmar: true })).status, 404);
        assert.equal((await admin.patch(`/api/usuarios/${e.id}/rol`, { rol: 'admin', confirmar: true })).status, 200);
        assert.equal((await admin.patch(`/api/usuarios/${e.id}/rol`, { rol: 'empleado', confirmar: true })).status, 200);
    });
    test('proteger al último admin (store)', () => {
        const unico = userStore.listar().filter((u) => u.rol === 'admin' && u.activo);
        assert.equal(unico.length, 1);
        assert.equal(userStore.cambiarRol(unico[0].id, 'empleado').codigo, 'ULTIMO_ADMIN');
        assert.equal(userStore.cambiarActivo(unico[0].id, false).codigo, 'ULTIMO_ADMIN');
        assert.equal(userStore.cambiarRol(999999, 'admin').codigo, 'NO_EXISTE');
        assert.equal(userStore.cambiarActivo(999999, true).codigo, 'NO_EXISTE');
    });
    test('último admin vía API -> 409 (con un segundo admin que intenta degradar al primero)', async () => {
        const e = await empleadoNuevo('admin2');
        await admin.patch(`/api/usuarios/${e.id}/rol`, { rol: 'admin', confirmar: true });
        const yoId = (await admin.get('/api/usuarios')).cuerpo.yo;
        // ahora hay 2: admin2 degrada a admin -> permitido; luego intenta degradar... queda 1
        const r1 = await e.c.patch(`/api/usuarios/${yoId}/rol`, { rol: 'empleado', confirmar: true });
        assert.equal(r1.status, 200);
        // admin original ya es empleado: el único admin es admin2 y no puede desactivarse a sí mismo
        assert.equal((await e.c.patch(`/api/usuarios/${e.id}/activo`, { activo: false })).status, 400);
        // devolver el rol al original para el resto de pruebas
        await e.c.patch(`/api/usuarios/${yoId}/rol`, { rol: 'admin', confirmar: true });
        await e.c.patch(`/api/usuarios/${e.id}/rol`, { rol: 'empleado', confirmar: true }).catch(() => {});
    });
    test('activar/desactivar: valida, no a sí mismo, cierra sesiones, 404', async () => {
        const e = await empleadoNuevo('act1');
        const yo = (await admin.get('/api/usuarios')).cuerpo.yo;
        assert.equal((await admin.patch(`/api/usuarios/${e.id}/activo`, { activo: 'si' })).status, 400);
        assert.equal((await admin.patch(`/api/usuarios/x/activo`, { activo: true })).status, 400);
        assert.equal((await admin.patch(`/api/usuarios/${yo}/activo`, { activo: false })).status, 400);
        assert.equal((await admin.patch('/api/usuarios/99999/activo', { activo: false })).status, 404);
        assert.equal((await admin.patch(`/api/usuarios/${e.id}/activo`, { activo: false })).status, 200);
        assert.equal((await e.c.get('/api/auth/sesion')).status, 401); // sesión cerrada
        assert.equal((await admin.patch(`/api/usuarios/${e.id}/activo`, { activo: true })).status, 200);
    });
    test('reset de contraseña: no a sí mismo, 404, id inválido, éxito revoca sesiones', async () => {
        const e = await empleadoNuevo('reset1');
        const yo = (await admin.get('/api/usuarios')).cuerpo.yo;
        assert.equal((await admin.post(`/api/usuarios/${yo}/reset-password`)).status, 400);
        assert.equal((await admin.post('/api/usuarios/zz/reset-password')).status, 400);
        assert.equal((await admin.post('/api/usuarios/99999/reset-password')).status, 404);
        const r = await admin.post(`/api/usuarios/${e.id}/reset-password`);
        assert.equal(r.status, 200);
        assert.ok(r.cuerpo.passwordTemporal.length >= 10);
        assert.equal((await e.c.get('/api/auth/sesion')).status, 401);
    });
    test('sesiones de otro usuario: listar, cerrar una, cerrar todas, casos de error', async () => {
        const e = await empleadoNuevo('adses1');
        const yo = (await admin.get('/api/usuarios')).cuerpo.yo;
        assert.equal((await admin.get('/api/usuarios/zz/sesiones')).status, 400);
        assert.equal((await admin.get('/api/usuarios/99999/sesiones')).status, 404);
        const l = await admin.get(`/api/usuarios/${e.id}/sesiones`);
        assert.equal(l.cuerpo.sesiones.length >= 1, true);
        // sobre uno mismo: la sesión actual aparece marcada y no se puede cerrar
        const propias = (await admin.get(`/api/usuarios/${yo}/sesiones`)).cuerpo.sesiones;
        const actual = propias.find((s) => s.actual);
        assert.equal((await admin.delete(`/api/usuarios/${yo}/sesiones/${actual.id}`)).status, 400);
        assert.equal((await admin.delete(`/api/usuarios/${e.id}/sesiones/${'a'.repeat(32)}`)).status, 404);
        assert.equal((await admin.delete('/api/usuarios/zz/sesiones/x')).status, 400);
        assert.equal((await admin.delete('/api/usuarios/99999/sesiones/x')).status, 404);
        assert.equal((await admin.delete(`/api/usuarios/${e.id}/sesiones/${l.cuerpo.sesiones[0].id}`)).status, 200);
        assert.equal((await admin.post('/api/usuarios/zz/sesiones/cerrar-todas')).status, 400);
        assert.equal((await admin.post('/api/usuarios/99999/sesiones/cerrar-todas')).status, 404);
        assert.equal((await admin.post(`/api/usuarios/${e.id}/sesiones/cerrar-todas`)).status, 200);
        const mias = await admin.post(`/api/usuarios/${yo}/sesiones/cerrar-todas`);
        assert.equal(mias.status, 200);
        assert.equal((await admin.get('/api/auth/sesion')).status, 200); // conserva la actual
    });
    test('crear usuario: si falla el hash, error genérico 500', async () => {
        const servicio = t.app.locals.auth.servicio;
        const original = servicio.hashear;
        servicio.hashear = async () => { throw new Error('bcrypt caído'); };
        const orig = console.error; console.error = () => {};
        const r = await admin.post('/api/usuarios', { username: 'falla1' });
        console.error = orig;
        servicio.hashear = original;
        assert.equal(r.status, 500);
    });
});

describe('authService y userStore (unidad)', () => {
    test('validarPassword y generarPasswordTemporal', () => {
        const s = t.app.locals.auth.servicio;
        assert.equal(s.validarPassword(5), 'Contraseña inválida');
        assert.ok(s.validarPassword('corta1'));
        assert.equal(s.validarPassword('ClaveBuena2026'), null);
        for (let i = 0; i < 20; i += 1) assert.equal(s.validarPassword(s.generarPasswordTemporal()), null);
    });
    test('sembrarAdminInicial: no hace nada con usuarios; avisa si faltan variables', async () => {
        const s = t.app.locals.auth.servicio;
        await s.sembrarAdminInicial();
        const config = require('../src/core/config/env');
        const { getDb } = require('../src/core/services/database');
        const filas = getDb().prepare('SELECT * FROM admin_users').all();
        // Con tabla vacía y sin variables: avisa (no crea).
        const respaldo = filas;
        getDb().exec('DELETE FROM admin_users');
        const antes = { ...config.adminPanel };
        config.adminPanel.usuarioInicial = null;
        const w = console.warn; let avisos = 0; console.warn = () => { avisos += 1; };
        await s.sembrarAdminInicial();
        console.warn = w;
        assert.equal(avisos, 1);
        assert.equal(userStore.contar(), 0);
        Object.assign(config.adminPanel, antes);
        // restaurar usuarios originales tal cual estaban
        const ins = getDb().prepare(`INSERT INTO admin_users (id, username, password_hash, creado_en, rol, activo, debe_cambiar_password, ultimo_login_en, creado_por)
            VALUES (@id, @username, @password_hash, @creado_en, @rol, @activo, @debe_cambiar_password, @ultimo_login_en, @creado_por)`);
        for (const f of respaldo) ins.run(f);
    });
    test('obtenerHashPorId inexistente -> null', () => assert.equal(userStore.obtenerHashPorId(999999), null));
    test('filaAUsuario(null) -> null', () => assert.equal(userStore.filaAUsuario(null), null));
});

describe('catálogo', () => {
    let sitioId, servId;
    test('empleado ve solo lo activo y sin gestionar; no puede crear', async () => {
        const e = await empleadoNuevo('cat1');
        const r = await e.c.get('/api/catalogo');
        assert.equal(r.cuerpo.puedeGestionar, false);
        assert.equal((await e.c.post('/api/catalogo/sitios', { clave: 'nope', nombre: 'Nope' })).status, 403);
    });
    test('crear sitio: validación, éxito, clave duplicada', async () => {
        assert.equal((await admin.post('/api/catalogo/sitios', { clave: 'A', nombre: 'x' })).status, 400);
        const ok = await admin.post('/api/catalogo/sitios', { clave: 'sitio-uno', nombre: 'Sitio Uno', url: 'https://uno.com' });
        assert.equal(ok.status, 201);
        sitioId = ok.cuerpo.sitio.id;
        assert.equal((await admin.post('/api/catalogo/sitios', { clave: 'sitio-uno', nombre: 'Otro' })).status, 409);
    });
    test('editar sitio: ids inválidos, inexistente, éxito', async () => {
        assert.equal((await admin.put('/api/catalogo/sitios/abc', { nombre: 'Uno' })).status, 400);
        assert.equal((await admin.put(`/api/catalogo/sitios/${sitioId}`, { nombre: '' })).status, 400);
        assert.equal((await admin.put('/api/catalogo/sitios/99999', { nombre: 'Uno' })).status, 404);
        const r = await admin.put(`/api/catalogo/sitios/${sitioId}`, { nombre: 'Sitio 1', url: '' });
        assert.equal(r.cuerpo.sitio.nombre, 'Sitio 1');
    });
    test('activar sitio: validaciones y 404', async () => {
        assert.equal((await admin.patch('/api/catalogo/sitios/abc/activo', { activo: true })).status, 400);
        assert.equal((await admin.patch(`/api/catalogo/sitios/${sitioId}/activo`, { activo: 'x' })).status, 400);
        assert.equal((await admin.patch('/api/catalogo/sitios/99999/activo', { activo: true })).status, 404);
        assert.equal((await admin.patch(`/api/catalogo/sitios/${sitioId}/activo`, { activo: true })).status, 200);
    });
    test('crear servicio: sitio inexistente, validación, éxito, duplicado', async () => {
        const cuerpo = { clave: 'plan', nombre: 'Plan', precio: 9.99, tipoCobro: 'unico' };
        assert.equal((await admin.post('/api/catalogo/sitios/99999/servicios', cuerpo)).status, 404);
        assert.equal((await admin.post('/api/catalogo/sitios/abc/servicios', cuerpo)).status, 400);
        assert.equal((await admin.post(`/api/catalogo/sitios/${sitioId}/servicios`, { ...cuerpo, precio: -1 })).status, 400);
        const ok = await admin.post(`/api/catalogo/sitios/${sitioId}/servicios`, cuerpo);
        assert.equal(ok.status, 201);
        servId = ok.cuerpo.servicio.id;
        assert.equal((await admin.post(`/api/catalogo/sitios/${sitioId}/servicios`, cuerpo)).status, 409);
    });
    test('editar servicio: audita precio anterior/nuevo solo si cambia', async () => {
        assert.equal((await admin.put('/api/catalogo/servicios/abc', { nombre: 'Plan', precio: 1 })).status, 400);
        assert.equal((await admin.put('/api/catalogo/servicios/99999', { nombre: 'Plan', precio: 1 })).status, 404);
        assert.equal((await admin.put(`/api/catalogo/servicios/${servId}`, { nombre: 'Plan', precio: 9.99, descripcion: 'd' })).status, 200);
        assert.equal((await admin.put(`/api/catalogo/servicios/${servId}`, { nombre: 'Plan', precio: 12 })).status, 200);
        const act = (await admin.get('/api/admin/actividad')).cuerpo.eventos.filter((e) => e.accion === 'servicio_editado');
        assert.equal(act[0].detalle.precioNuevo, '12.00');
        assert.equal(act[1].detalle.precioNuevo, undefined);
    });
    test('activar servicio: validación, 404, desactivar/activar', async () => {
        assert.equal((await admin.patch('/api/catalogo/servicios/abc/activo', { activo: true })).status, 400);
        assert.equal((await admin.patch(`/api/catalogo/servicios/${servId}/activo`, { activo: 1 })).status, 400);
        assert.equal((await admin.patch('/api/catalogo/servicios/99999/activo', { activo: true })).status, 404);
        assert.equal((await admin.patch(`/api/catalogo/servicios/${servId}/activo`, { activo: false })).status, 200);
        const visibleParaEmpleado = (await (await empleadoNuevo('cat2')).c.get('/api/catalogo')).cuerpo.sitios[0].servicios;
        assert.equal(visibleParaEmpleado.length, 0);
        assert.equal((await admin.patch(`/api/catalogo/servicios/${servId}/activo`, { activo: true })).status, 200);
    });
    test('store: obtenerServicio, listar con y sin filtro', () => {
        const store = require('../src/features/catalog/catalogStore');
        assert.equal(store.obtenerServicio(99999), null);
        assert.ok(store.listarCatalogo({ soloActivos: true }).length >= 1);
        assert.ok(store.listarCatalogo().length >= 1);
        assert.equal(store.crearSitio({ clave: 'sitio-dos', nombre: 'Dos' }).ok, true);
    });
});

describe('clientes', () => {
    let clienteId;
    test('se registran al pagar; sin permiso 403 al empleado', async () => {
        const orden = await crearCliente(t.base).post('/api/payment/crear-link', { monto: 5 }, { cabeceras: { 'x-api-key': process.env.ADMIN_API_KEY } });
        await crearCliente(t.base).post('/api/payment/crear-checkout', { orderId: orden.cuerpo.orderId, cliente: CLIENTE_VALIDO });
        const l = await admin.get('/api/clientes');
        assert.equal(l.cuerpo.total, 1);
        clienteId = l.cuerpo.clientes[0].id;
        assert.equal(l.cuerpo.clientes[0].email, 'juan@correo.com');
        const e = await empleadoNuevo('cli1');
        assert.equal((await e.c.get('/api/clientes')).status, 403);
    });
    test('un formulario público NUNCA pisa datos existentes, solo rellena vacíos', async () => {
        const store = require('../src/features/customers/customerStore');
        const { getDb } = require('../src/core/services/database');
        getDb().prepare("UPDATE clientes SET segundo_nombre = '', telefono = '', direccion = '' WHERE id = ?").run(clienteId);
        const id = store.registrarDesdeCheckout({ ...CLIENTE_VALIDO, nombre: 'Impostor', email: 'otro@x.com', segundoNombre: 'Nuevo', telefono: '0987654321', direccion: 'Calle 9', pais: 'EC' });
        assert.equal(id, clienteId);
        const c = store.obtener(clienteId);
        assert.equal(c.nombre, 'Juan');              // no se pisó
        assert.equal(c.email, 'juan@correo.com');    // no se pisó
        assert.equal(c.telefono, '0987654321');      // se rellenó
        assert.equal(c.segundoNombre, 'Nuevo');
        assert.equal(store.registrarDesdeCheckout({ ...CLIENTE_VALIDO, identificacion: '  ' }), null);
        assert.ok(store.registrarDesdeCheckout({ ...CLIENTE_VALIDO, identificacion: 'ab123', segundoNombre: undefined, pais: undefined }));
    });
    test('con datos ya completos, un nuevo formulario no cambia NADA (ni teléfono, ni dirección, ni segundo nombre)', async () => {
        const store = require('../src/features/customers/customerStore');
        const antes = store.obtener(clienteId);
        assert.ok(antes.telefono && antes.direccion && antes.segundoNombre);
        store.registrarDesdeCheckout({ ...CLIENTE_VALIDO, telefono: '0900000000', direccion: 'Otra calle', segundoNombre: 'Otro' });
        const despues = store.obtener(clienteId);
        for (const campo of ['nombre', 'segundoNombre', 'apellido', 'email', 'telefono', 'direccion']) {
            assert.equal(despues[campo], antes[campo], campo);
        }
        assert.ok(despues.consentimientoEn >= antes.consentimientoEn); // el consentimiento sí se renueva
    });
    test('búsqueda: por nombre, cédula; con comodines escapados; paginación', async () => {
        assert.equal((await admin.get('/api/clientes?q=Juan')).cuerpo.total >= 1, true);
        assert.equal((await admin.get('/api/clientes?q=1712345678')).cuerpo.total, 1);
        assert.equal((await admin.get('/api/clientes?q=%25')).cuerpo.total, 0);
        assert.equal((await admin.get('/api/clientes?q=_')).cuerpo.total, 0);
        const p = await admin.get('/api/clientes?porPagina=1&pagina=2');
        assert.equal(p.cuerpo.pagina, 2);
        assert.equal((await admin.get('/api/clientes?porPagina=9999&pagina=-4')).cuerpo.porPagina, 100);
        assert.equal((await admin.get('/api/clientes?q[]=a')).status, 200);
    });
    test('obtener y editar: id inválido, 404, validación, éxito (audita campos, no valores)', async () => {
        assert.equal((await admin.get('/api/clientes/abc')).status, 400);
        assert.equal((await admin.get('/api/clientes/99999')).status, 404);
        assert.equal((await admin.get(`/api/clientes/${clienteId}`)).status, 200);
        const base = { nombre: 'Juan', apellido: 'Pérez', email: 'j@c.com', telefono: '0991234567', direccion: 'Calle 1' };
        assert.equal((await admin.put('/api/clientes/abc', base)).status, 400);
        assert.equal((await admin.put(`/api/clientes/${clienteId}`, { ...base, email: 'malo' })).status, 400);
        assert.equal((await admin.put('/api/clientes/abc', { ...base, email: 'malo' })).status, 400);
        assert.equal((await admin.put('/api/clientes/99999', base)).status, 404);
        assert.equal((await admin.put(`/api/clientes/${clienteId}`, { ...base, email: 'NUEVO@C.COM' })).status, 200);
        assert.equal((await admin.put(`/api/clientes/${clienteId}`, { ...base, email: 'nuevo@c.com', segundoNombre: undefined })).status, 200);
        const ev = (await admin.get('/api/admin/actividad')).cuerpo.eventos.find((e) => e.accion === 'cliente_editado');
        assert.ok(!JSON.stringify(ev).includes('nuevo@c.com'));
    });
});

describe('panel: páginas y API', () => {
    test('páginas protegidas redirigen sin sesión; /login redirige con sesión', async () => {
        const c = crearCliente(t.base);
        for (const ruta of ['/panel', '/panel/nuevo-link', '/panel/catalogo', '/panel/clientes', '/panel/usuarios', '/panel/actividad', '/cuenta/sesiones', '/cuenta/password']) {
            const r = await c.get(ruta);
            assert.equal(r.status, 302, ruta);
            assert.equal(r.cabeceras.get('location'), '/login');
        }
        assert.equal((await c.get('/login')).status, 200);
        assert.equal((await admin.get('/login')).cabeceras.get('location'), '/panel');
        for (const ruta of ['/panel', '/panel/nuevo-link', '/panel/catalogo', '/panel/clientes', '/panel/usuarios', '/panel/actividad', '/cuenta/sesiones', '/cuenta/password']) {
            assert.equal((await admin.get(ruta)).status, 200, ruta);
        }
    });
    test('empleado sin permiso para una página vuelve a /panel', async () => {
        const e = await empleadoNuevo('pag1');
        assert.equal((await e.c.get('/panel/usuarios')).cabeceras.get('location'), '/panel');
        assert.equal((await e.c.get('/panel/clientes')).cabeceras.get('location'), '/panel');
        assert.equal((await e.c.get('/panel')).status, 200);
    });
    test('/admin.html redirige 301 al generador', async () => {
        const r = await crearCliente(t.base).get('/admin.html');
        assert.equal(r.status, 301);
    });
    test('transacciones: filtros, estado inválido, permisos', async () => {
        assert.equal((await admin.get('/api/admin/transacciones')).status, 200);
        assert.equal((await admin.get('/api/admin/transacciones?estado=pagado&porPagina=1000&pagina=zz')).status, 200);
        assert.equal((await admin.get('/api/admin/transacciones?estado=inventado')).status, 400);
        assert.equal((await admin.get('/api/admin/transacciones?clienteId=1&servicioId=1')).status, 200);
        assert.equal((await crearCliente(t.base).get('/api/admin/transacciones')).status, 401);
    });
    test('transacciones: un fallo interno se responde con error genérico', async () => {
        const store = require('../src/features/payment-link/orderStore');
        const original = store.listarOrdenes;
        store.listarOrdenes = () => { throw new Error('db caída'); };
        const orig = console.error; console.error = () => {};
        const r = await admin.get('/api/admin/transacciones');
        console.error = orig;
        store.listarOrdenes = original;
        assert.equal(r.status, 500);
    });
    test('actividad: paginación y permiso', async () => {
        const r = await admin.get('/api/admin/actividad?porPagina=2&pagina=1');
        assert.equal(r.cuerpo.eventos.length, 2);
        assert.equal((await admin.get('/api/admin/actividad?porPagina=zz&pagina=zz')).status, 200);
        const e = await empleadoNuevo('act2');
        assert.equal((await e.c.get('/api/admin/actividad')).status, 403);
    });
    test('auditoría: detalle largo se recorta y valores nulos se toleran', () => {
        const audit = require('../src/features/audit/auditService');
        audit.registrar({ actor: null, accion: 'x', detalle: { texto: 'a'.repeat(2000) }, ip: null });
        const e = audit.listar({ porPagina: 1 }).eventos[0];
        assert.equal(e.detalle, null); // JSON cortado a 1000 chars queda inválido -> null
        audit.registrar({ actor: 'z', accion: 'y' });
        assert.equal(audit.listar().eventos[0].detalle, null);
    });
    test('auditoría: un fallo de base de datos no rompe', () => {
        const audit = require('../src/features/audit/auditService');
        const orig = console.error; console.error = () => {};
        assert.doesNotThrow(() => audit.registrar({ accion: { toString() { throw new Error('x'); } } }));
        console.error = orig;
    });
});

describe('servidor general', () => {
    test('/health, 404 y JSON mal formado', async () => {
        const c = crearCliente(t.base);
        assert.equal((await c.get('/health')).cuerpo.ok, true);
        assert.equal((await c.get('/no-existe')).status, 404);
        const orig = console.error; console.error = () => {};
        const r = await c.post('/api/auth/login', undefined, { texto: '{roto' });
        console.error = orig;
        assert.equal(r.status, 400);
    });
    test('cabeceras de seguridad presentes', async () => {
        const r = await crearCliente(t.base).get('/health');
        assert.ok(r.cabeceras.get('content-security-policy').includes("default-src 'self'"));
        assert.equal(r.cabeceras.get('x-content-type-options'), 'nosniff');
    });
    test('estado de módulos: todos montados', () => {
        assert.deepEqual(Object.values(t.app.locals.estadoModulos), Array(7).fill('ok'));
    });
});