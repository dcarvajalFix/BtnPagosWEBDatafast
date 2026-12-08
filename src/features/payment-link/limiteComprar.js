const path = require('path');
const rateLimit = require('express-rate-limit');

const PAGINA_ERROR = path.join(__dirname, '../../../public/enlace-no-disponible.html');

// Cada clic en un botón de pago crea una orden nueva en la base de datos.
// Este límite (por IP) evita que alguien llene la tabla de órdenes a base de
// clics repetidos. Es holgado para un cliente real que reintenta.
const limiteComprar = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 15,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req, res) => {
        res.status(429).sendFile(PAGINA_ERROR);
    },
});

module.exports = { limiteComprar };