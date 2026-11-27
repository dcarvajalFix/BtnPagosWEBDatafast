const { z } = require('zod');
const { crearLinkSchema, validar } = require('../../core/validators/paymentValidators');

// Mismo contrato que el link original + caducidad opcional en minutos
// (de 5 minutos a 7 días). Si no se envía, rige ORDER_TTL_MINUTES.
const MINUTOS_MIN = 5;
const MINUTOS_MAX = 7 * 24 * 60;

const ttlMinutos = z.number().int().min(MINUTOS_MIN).max(MINUTOS_MAX).optional();

const crearLinkConCaducidadSchema = crearLinkSchema.extend({ ttlMinutos });

// Link desde el catálogo: el monto y la descripción NO vienen del cliente,
// salen del servicio guardado en el servidor.
const crearLinkDesdeCatalogoSchema = z.object({
    servicioId: z.number().int().positive(),
    ttlMinutos,
});

const validarMontoLibre = validar(crearLinkConCaducidadSchema);
const validarDesdeCatalogo = validar(crearLinkDesdeCatalogoSchema);

/** Elige el contrato según venga o no un servicioId. */
function validarCrearLink(req, res, next) {
    const desdeCatalogo = req.body && typeof req.body === 'object' && req.body.servicioId !== undefined;
    return (desdeCatalogo ? validarDesdeCatalogo : validarMontoLibre)(req, res, next);
}

module.exports = { crearLinkConCaducidadSchema, crearLinkDesdeCatalogoSchema, validarCrearLink, MINUTOS_MIN, MINUTOS_MAX };