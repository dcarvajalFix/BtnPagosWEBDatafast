/*
  CATALOG STORE (tablas sitios y servicios)
  -------------------------------------------
  Sitios = cada página web de FIX Group que vende algo.
  Servicios = lo que vende cada sitio (precio, descripción, cómo se cobra).

  Nada se borra: se desactiva (los pagos ya hechos siguen apuntando al
  servicio). La "clave" de sitio y de servicio y el tipo de cobro no se
  pueden cambiar una vez creados: irán en los botones de pago de otras
  páginas y en las suscripciones.
*/

const { getDb } = require('../../core/services/database');

const db = getDb();

db.exec(`
    CREATE TABLE IF NOT EXISTS sitios (
        id             INTEGER PRIMARY KEY AUTOINCREMENT,
        clave          TEXT UNIQUE NOT NULL,
        nombre         TEXT NOT NULL,
        url            TEXT,
        activo         INTEGER NOT NULL DEFAULT 1,
        creado_en      INTEGER NOT NULL,
        actualizado_en INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS servicios (
        id                 INTEGER PRIMARY KEY AUTOINCREMENT,
        sitio_id           INTEGER NOT NULL REFERENCES sitios(id),
        clave              TEXT NOT NULL,
        nombre             TEXT NOT NULL,
        descripcion        TEXT NOT NULL DEFAULT '',
        precio             TEXT NOT NULL,
        moneda             TEXT NOT NULL DEFAULT 'USD',
        tipo_cobro         TEXT NOT NULL,
        periodicidad       TEXT,
        ciclos             INTEGER,
        caducidad_link_min INTEGER,
        activo             INTEGER NOT NULL DEFAULT 1,
        creado_en          INTEGER NOT NULL,
        actualizado_en     INTEGER NOT NULL,
        UNIQUE (sitio_id, clave)
    );
    CREATE INDEX IF NOT EXISTS idx_servicios_sitio ON servicios(sitio_id);
`);

function filaASitio(f) {
    if (!f) return null;
    return {
        id: f.id,
        clave: f.clave,
        nombre: f.nombre,
        url: f.url || '',
        activo: !!f.activo,
        creadoEn: f.creado_en,
        actualizadoEn: f.actualizado_en,
    };
}

function filaAServicio(f) {
    if (!f) return null;
    return {
        id: f.id,
        sitioId: f.sitio_id,
        clave: f.clave,
        nombre: f.nombre,
        descripcion: f.descripcion || '',
        precio: f.precio,
        moneda: f.moneda,
        tipoCobro: f.tipo_cobro,
        periodicidad: f.periodicidad || null,
        ciclos: f.ciclos === undefined ? null : f.ciclos,
        caducidadLinkMin: f.caducidad_link_min || null,
        activo: !!f.activo,
        creadoEn: f.creado_en,
        actualizadoEn: f.actualizado_en,
    };
}

function esClaveDuplicada(err) {
    return err && typeof err.code === 'string' && err.code.startsWith('SQLITE_CONSTRAINT');
}

/** Catálogo completo agrupado por sitio. soloActivos oculta lo desactivado. */
function listarCatalogo({ soloActivos = false } = {}) {
    const sitios = db.prepare(`SELECT * FROM sitios ${soloActivos ? 'WHERE activo = 1' : ''} ORDER BY activo DESC, nombre COLLATE NOCASE`).all();
    const servicios = db.prepare(`SELECT * FROM servicios ${soloActivos ? 'WHERE activo = 1' : ''} ORDER BY activo DESC, nombre COLLATE NOCASE`).all();

    return sitios.map((s) => ({
        ...filaASitio(s),
        servicios: servicios.filter((v) => v.sitio_id === s.id).map(filaAServicio),
    }));
}

function obtenerSitio(id) {
    return filaASitio(db.prepare('SELECT * FROM sitios WHERE id = ?').get(id));
}

function obtenerServicio(id) {
    return filaAServicio(db.prepare('SELECT * FROM servicios WHERE id = ?').get(id));
}

/** Devuelve { ok, sitio } o { ok:false, codigo }. */
function crearSitio({ clave, nombre, url }) {
    const ahora = Date.now();
    try {
        const info = db.prepare(`
            INSERT INTO sitios (clave, nombre, url, activo, creado_en, actualizado_en)
            VALUES (?, ?, ?, 1, ?, ?)
        `).run(clave, nombre, url || null, ahora, ahora);
        return { ok: true, sitio: obtenerSitio(info.lastInsertRowid) };
    } catch (err) {
        if (esClaveDuplicada(err)) return { ok: false, codigo: 'CLAVE_DUPLICADA' };
        throw err;
    }
}

function actualizarSitio(id, { nombre, url }) {
    const anterior = obtenerSitio(id);
    if (!anterior) return { ok: false, codigo: 'NO_EXISTE' };
    db.prepare('UPDATE sitios SET nombre = ?, url = ?, actualizado_en = ? WHERE id = ?')
        .run(nombre, url || null, Date.now(), id);
    return { ok: true, anterior, sitio: obtenerSitio(id) };
}

function cambiarActivoSitio(id, activo) {
    if (!obtenerSitio(id)) return { ok: false, codigo: 'NO_EXISTE' };
    db.prepare('UPDATE sitios SET activo = ?, actualizado_en = ? WHERE id = ?').run(activo ? 1 : 0, Date.now(), id);
    return { ok: true, sitio: obtenerSitio(id) };
}

function crearServicio(sitioId, d) {
    if (!obtenerSitio(sitioId)) return { ok: false, codigo: 'SITIO_NO_EXISTE' };
    const ahora = Date.now();
    try {
        const info = db.prepare(`
            INSERT INTO servicios
                (sitio_id, clave, nombre, descripcion, precio, moneda, tipo_cobro, periodicidad, ciclos,
                 caducidad_link_min, activo, creado_en, actualizado_en)
            VALUES (?, ?, ?, ?, ?, 'USD', ?, ?, ?, ?, 1, ?, ?)
        `).run(sitioId, d.clave, d.nombre, d.descripcion || '', d.precio, d.tipoCobro,
            d.periodicidad || null, d.ciclos || null, d.caducidadLinkMin || null, ahora, ahora);
        return { ok: true, servicio: obtenerServicio(info.lastInsertRowid) };
    } catch (err) {
        if (esClaveDuplicada(err)) return { ok: false, codigo: 'CLAVE_DUPLICADA' };
        throw err;
    }
}

/** Solo se editan nombre, descripción, precio y caducidad del link. */
function actualizarServicio(id, d) {
    const anterior = obtenerServicio(id);
    if (!anterior) return { ok: false, codigo: 'NO_EXISTE' };
    db.prepare(`
        UPDATE servicios SET nombre = ?, descripcion = ?, precio = ?, caducidad_link_min = ?, actualizado_en = ?
        WHERE id = ?
    `).run(d.nombre, d.descripcion || '', d.precio, d.caducidadLinkMin || null, Date.now(), id);
    return { ok: true, anterior, servicio: obtenerServicio(id) };
}

function cambiarActivoServicio(id, activo) {
    if (!obtenerServicio(id)) return { ok: false, codigo: 'NO_EXISTE' };
    db.prepare('UPDATE servicios SET activo = ?, actualizado_en = ? WHERE id = ?').run(activo ? 1 : 0, Date.now(), id);
    return { ok: true, servicio: obtenerServicio(id) };
}


function resolverParaVenta(servicioId) {
    return validarVendible(obtenerServicio(servicioId));
}

/** Igual que resolverParaVenta, pero por las claves públicas que van en el botón de pago. */
function resolverPorClaves(sitioClave, servicioClave) {
    const fila = db.prepare(`
        SELECT v.* FROM servicios v
        JOIN sitios s ON s.id = v.sitio_id
        WHERE s.clave = ? AND v.clave = ?
    `).get(String(sitioClave), String(servicioClave));
    return validarVendible(filaAServicio(fila));
}

function validarVendible(servicio) {
    if (!servicio) return { ok: false, estado: 404, mensaje: 'El servicio no existe' };

    const sitio = obtenerSitio(servicio.sitioId);
    if (!servicio.activo || !sitio || !sitio.activo) {
        return { ok: false, estado: 409, mensaje: 'Este servicio está desactivado' };
    }
    if (servicio.tipoCobro !== 'unico') {
        return { ok: false, estado: 409, mensaje: 'Los servicios recurrentes todavía no se pueden vender' };
    }

    return { ok: true, servicio: { ...servicio, sitioNombre: sitio.nombre } };
}

module.exports = {
    listarCatalogo,
    obtenerSitio,
    obtenerServicio,
    crearSitio,
    actualizarSitio,
    cambiarActivoSitio,
    crearServicio,
    actualizarServicio,
    cambiarActivoServicio,
    resolverParaVenta,
    resolverPorClaves,
};