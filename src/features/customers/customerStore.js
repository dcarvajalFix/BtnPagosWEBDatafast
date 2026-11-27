/*
  CUSTOMER STORE (tabla clientes)
  ---------------------------------
  Un cliente = una persona (identificada por su cédula) que ya pagó o intentó
  pagar. Se crea solo cuando alguien llega al paso de pago.

  Regla de privacidad/integridad: el formulario de pago es público, así que
  NUNCA sobrescribe los datos de un cliente que ya existe (alguien podría
  teclear la cédula de otra persona). Solo completa campos que estén vacíos.
  Corregir datos es una acción del administrador.
*/

const { getDb } = require('../../core/services/database');

const db = getDb();

db.exec(`
    CREATE TABLE IF NOT EXISTS clientes (
        id               INTEGER PRIMARY KEY AUTOINCREMENT,
        identificacion   TEXT UNIQUE NOT NULL,
        nombre           TEXT NOT NULL,
        segundo_nombre   TEXT NOT NULL DEFAULT '',
        apellido         TEXT NOT NULL,
        email            TEXT NOT NULL,
        telefono         TEXT NOT NULL,
        direccion        TEXT NOT NULL,
        pais             TEXT NOT NULL DEFAULT 'EC',
        creado_en        INTEGER NOT NULL,
        actualizado_en   INTEGER NOT NULL,
        consentimiento_en INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_clientes_email ON clientes(email);
`);

function filaACliente(f) {
    if (!f) return null;
    return {
        id: f.id,
        identificacion: f.identificacion,
        nombre: f.nombre,
        segundoNombre: f.segundo_nombre || '',
        apellido: f.apellido,
        email: f.email,
        telefono: f.telefono,
        direccion: f.direccion,
        pais: f.pais,
        creadoEn: f.creado_en,
        actualizadoEn: f.actualizado_en,
        consentimientoEn: f.consentimiento_en || null,
    };
}

const normalizarIdentificacion = (v) => String(v || '').trim().toUpperCase();
const normalizarEmail = (v) => String(v || '').trim().toLowerCase();

/**
 * Registra (o reconoce) al cliente que acaba de pasar al pago. Devuelve su id.
 * `cliente` es el mismo objeto que valida el checkout.
 */
function registrarDesdeCheckout(cliente) {
    const identificacion = normalizarIdentificacion(cliente.identificacion);
    if (!identificacion) return null;
    const ahora = Date.now();

    const existente = db.prepare('SELECT * FROM clientes WHERE identificacion = ?').get(identificacion);
    if (!existente) {
        const info = db.prepare(`
            INSERT INTO clientes (identificacion, nombre, segundo_nombre, apellido, email, telefono, direccion, pais,
                                  creado_en, actualizado_en, consentimiento_en)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(identificacion, cliente.nombre, cliente.segundoNombre || '', cliente.apellido,
            normalizarEmail(cliente.email), cliente.telefono, cliente.direccion, cliente.pais || 'EC', ahora, ahora, ahora);
        return Number(info.lastInsertRowid);
    }

    // Ya existe: solo se completa lo que esté vacío y se renueva el consentimiento.
    db.prepare(`
        UPDATE clientes SET
            segundo_nombre = CASE WHEN segundo_nombre = '' THEN ? ELSE segundo_nombre END,
            telefono       = CASE WHEN telefono = '' THEN ? ELSE telefono END,
            direccion      = CASE WHEN direccion = '' THEN ? ELSE direccion END,
            consentimiento_en = ?
        WHERE id = ?
    `).run(cliente.segundoNombre || '', cliente.telefono, cliente.direccion, ahora, existente.id);
    return existente.id;
}

function escaparLike(texto) {
    return texto.replace(/[\\%_]/g, (c) => '\\' + c);
}

function listar({ q = '', pagina = 1, porPagina = 25 } = {}) {
    const offset = (pagina - 1) * porPagina;
    const busqueda = String(q || '').trim().slice(0, 80);

    let where = '';
    const params = [];
    if (busqueda) {
        const patron = '%' + escaparLike(busqueda) + '%';
        where = `WHERE nombre LIKE ? ESCAPE '\\' OR apellido LIKE ? ESCAPE '\\' OR email LIKE ? ESCAPE '\\'
                 OR identificacion LIKE ? ESCAPE '\\' OR telefono LIKE ? ESCAPE '\\'
                 OR (nombre || ' ' || apellido) LIKE ? ESCAPE '\\'`;
        params.push(patron, patron, patron, patron, patron, patron);
    }

    const filas = db.prepare(`SELECT * FROM clientes ${where} ORDER BY creado_en DESC LIMIT ? OFFSET ?`).all(...params, porPagina, offset);
    const total = db.prepare(`SELECT COUNT(*) AS c FROM clientes ${where}`).get(...params).c;

    return {
        clientes: filas.map(filaACliente),
        total,
        pagina,
        porPagina,
        totalPaginas: Math.max(1, Math.ceil(total / porPagina)),
    };
}

function obtener(id) {
    return filaACliente(db.prepare('SELECT * FROM clientes WHERE id = ?').get(id));
}

/** Corrección manual por el administrador. La cédula no se cambia. */
function actualizar(id, d) {
    const anterior = obtener(id);
    if (!anterior) return { ok: false, codigo: 'NO_EXISTE' };
    db.prepare(`
        UPDATE clientes SET nombre = ?, segundo_nombre = ?, apellido = ?, email = ?, telefono = ?, direccion = ?, actualizado_en = ?
        WHERE id = ?
    `).run(d.nombre, d.segundoNombre || '', d.apellido, normalizarEmail(d.email), d.telefono, d.direccion, Date.now(), id);
    return { ok: true, anterior, cliente: obtener(id) };
}

module.exports = { registrarDesdeCheckout, listar, obtener, actualizar };