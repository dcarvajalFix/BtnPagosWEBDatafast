const { z } = require('zod');
const store = require('./customerStore');
const { auditar } = require('../../shared/eventos');

const editarSchema = z.object({
    nombre: z.string().trim().min(1).max(48),
    segundoNombre: z.string().trim().max(50).optional().default(''),
    apellido: z.string().trim().min(1).max(48),
    email: z.string().trim().email().max(128),
    telefono: z.string().trim().min(7).max(25),
    direccion: z.string().trim().min(1).max(100),
});

function idDe(valor) {
    const id = Number.parseInt(valor, 10);
    return Number.isInteger(id) && id > 0 ? id : null;
}

function listar(req, res) {
    const pagina = Math.max(1, parseInt(req.query.pagina, 10) || 1);
    const porPagina = Math.min(100, Math.max(1, parseInt(req.query.porPagina, 10) || 25));
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    res.json({ ok: true, ...store.listar({ q, pagina, porPagina }) });
}

function obtener(req, res) {
    const id = idDe(req.params.id);
    if (!id) return res.status(400).json({ ok: false, mensaje: 'Datos inválidos' });
    const cliente = store.obtener(id);
    if (!cliente) return res.status(404).json({ ok: false, mensaje: 'Cliente no encontrado' });
    res.json({ ok: true, cliente });
}

function editar(req, res) {
    const id = idDe(req.params.id);
    const parsed = editarSchema.safeParse(req.body);
    if (!id || !parsed.success) {
        return res.status(400).json({ ok: false, mensaje: parsed.success ? 'Datos inválidos' : 'Revisa los datos: ' + parsed.error.issues[0].message });
    }
    const r = store.actualizar(id, parsed.data);
    if (!r.ok) return res.status(404).json({ ok: false, mensaje: 'Cliente no encontrado' });

    // Se audita qué campos cambiaron, sin guardar los valores (son datos personales).
    const campos = Object.keys(parsed.data).filter((k) => (r.anterior[k] || '') !== (r.cliente[k] || ''));
    auditar(req, 'cliente_editado', { clienteId: id, campos: campos.join(', ') || 'ninguno' });
    res.json({ ok: true, cliente: r.cliente });
}

module.exports = { listar, obtener, editar };