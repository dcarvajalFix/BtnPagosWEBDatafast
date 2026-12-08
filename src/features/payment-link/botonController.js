/*
  BOTÓN DE PAGO POR REDIRECCIÓN
  ------------------------------
  Las páginas de FIX Group enlazan a /comprar/<sitio>/<servicio>. Cada visita
  crea una orden NUEVA con el precio del catálogo (el navegador no manda
  ningún monto) y redirige al checkout normal /pagar/<orderId>.
*/

const path = require('path');
const orderStore = require('./orderStore');

const PAGINA_ERROR = path.join(__dirname, '../../../public/enlace-no-disponible.html');

function comprar(req, res) {
    // El enlace nunca se guarda en caché: cada visita debe crear su propia orden.
    res.set('Cache-Control', 'no-store');

    const catalogo = req.app.locals.catalogo;
    if (!catalogo) return res.status(503).sendFile(PAGINA_ERROR);

    const { sitio, servicio: clave } = req.params;
    const r = catalogo.resolverPorClaves(sitio, clave);
    if (!r.ok) return res.status(r.estado).sendFile(PAGINA_ERROR);

    // HEAD (vista previa de chats, antivirus, etc.) no debe crear órdenes.
    if (req.method === 'HEAD') return res.status(204).end();

    const s = r.servicio;
    const orden = orderStore.crearOrden({
        monto: s.precio,
        moneda: s.moneda,
        descripcion: s.nombre,
        creadoPor: `boton:${sitio}/${clave}`,
        ttlMinutos: s.caducidadLinkMin || null,
        servicio: s,
    });

    res.redirect(302, `/pagar/${orden.orderId}`);
}

module.exports = { comprar };