const store = require('./catalogStore');
const {
    sitioCrearSchema, sitioEditarSchema, servicioCrearSchema, servicioEditarSchema, activoSchema,
} = require('./catalogSchemas');
const { auditar } = require('../../shared/eventos');

function idDe(valor) {
    const id = Number.parseInt(valor, 10);
    return Number.isInteger(id) && id > 0 ? id : null;
}

/** Valida el body y, si falla, responde 400 con el primer mensaje legible. */

function leer(schema, req, res) {
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
        res.status(400).json({ ok: false, mensaje: parsed.error.issues[0].message });
        return null;
    }
    return parsed.data;
}

function error(res, codigo) {
    if (codigo === 'NO_EXISTE' || codigo === 'SITIO_NO_EXISTE') return res.status(404).json({ ok: false, mensaje: 'No encontrado' });
    if (codigo === 'CLAVE_DUPLICADA') return res.status(409).json({ ok: false, mensaje: 'Ya existe uno con esa clave' });
    return res.status(400).json({ ok: false, mensaje: 'No se pudo completar la acción' });
}

/** Empleados solo ven lo activo (es lo que pueden vender); el admin ve todo. */
function listar(req, res) {
    const puedeGestionar = req.app.locals.auth.permisos.tienePermiso(req.usuario.rol, 'catalogo:gestionar');
    res.json({ ok: true, sitios: store.listarCatalogo({ soloActivos: !puedeGestionar }), puedeGestionar });
}

function crearSitio(req, res) {
    const datos = leer(sitioCrearSchema, req, res);
    if (!datos) return;
    const r = store.crearSitio(datos);
    if (!r.ok) return error(res, r.codigo);
    auditar(req, 'sitio_creado', { sitio: r.sitio.clave });
    res.status(201).json({ ok: true, sitio: r.sitio });
}

function editarSitio(req, res) {
    const id = idDe(req.params.id);
    const datos = id && leer(sitioEditarSchema, req, res);
    if (!id) return res.status(400).json({ ok: false, mensaje: 'Datos inválidos' });
    if (!datos) return;
    const r = store.actualizarSitio(id, datos);
    if (!r.ok) return error(res, r.codigo);
    auditar(req, 'sitio_editado', { sitio: r.sitio.clave });
    res.json({ ok: true, sitio: r.sitio });
}

function activarSitio(req, res) {
    const id = idDe(req.params.id);
    const datos = id && leer(activoSchema, req, res);
    if (!id) return res.status(400).json({ ok: false, mensaje: 'Datos inválidos' });
    if (!datos) return;
    const r = store.cambiarActivoSitio(id, datos.activo);
    if (!r.ok) return error(res, r.codigo);
    auditar(req, datos.activo ? 'sitio_activado' : 'sitio_desactivado', { sitio: r.sitio.clave });
    res.json({ ok: true, sitio: r.sitio });
}

function crearServicio(req, res) {
    const sitioId = idDe(req.params.id);
    const datos = sitioId && leer(servicioCrearSchema, req, res);
    if (!sitioId) return res.status(400).json({ ok: false, mensaje: 'Datos inválidos' });
    if (!datos) return;
    const r = store.crearServicio(sitioId, datos);
    if (!r.ok) return error(res, r.codigo);
    auditar(req, 'servicio_creado', { servicio: r.servicio.clave, precio: r.servicio.precio, tipo: r.servicio.tipoCobro });
    res.status(201).json({ ok: true, servicio: r.servicio });
}

function editarServicio(req, res) {
    const id = idDe(req.params.id);
    const datos = id && leer(servicioEditarSchema, req, res);
    if (!id) return res.status(400).json({ ok: false, mensaje: 'Datos inválidos' });
    if (!datos) return;
    const r = store.actualizarServicio(id, datos);
    if (!r.ok) return error(res, r.codigo);

    const detalle = { servicio: r.servicio.clave };
    if (r.anterior.precio !== r.servicio.precio) {
        detalle.precioAnterior = r.anterior.precio;
        detalle.precioNuevo = r.servicio.precio;
    }
    auditar(req, 'servicio_editado', detalle);
    res.json({ ok: true, servicio: r.servicio });
}

function activarServicio(req, res) {
    const id = idDe(req.params.id);
    const datos = id && leer(activoSchema, req, res);
    if (!id) return res.status(400).json({ ok: false, mensaje: 'Datos inválidos' });
    if (!datos) return;
    const r = store.cambiarActivoServicio(id, datos.activo);
    if (!r.ok) return error(res, r.codigo);
    auditar(req, datos.activo ? 'servicio_activado' : 'servicio_desactivado', { servicio: r.servicio.clave });
    res.json({ ok: true, servicio: r.servicio });
}

module.exports = { listar, crearSitio, editarSitio, activarSitio, crearServicio, editarServicio, activarServicio };