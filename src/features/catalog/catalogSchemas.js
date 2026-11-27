const { z } = require('zod');
const { crearLinkSchema } = require('../../core/validators/paymentValidators');

// Mismo criterio de monto que los links: > 0, tope MONTO_MAXIMO, 2 decimales.
const precio = crearLinkSchema.shape.monto;

const clave = z
    .string()
    .trim()
    .toLowerCase()
    .min(3, 'La clave debe tener al menos 3 caracteres')
    .max(40, 'La clave puede tener hasta 40 caracteres')
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'La clave solo admite letras minúsculas, números y guiones (ej: mi-sitio)');

const url = z
    .string()
    .trim()
    .max(200)
    .refine((v) => {
        if (v === '') return true;
        try { return ['http:', 'https:'].includes(new URL(v).protocol); } catch (_) { return false; }
    }, 'La dirección debe empezar con http:// o https://')
    .optional()
    .default('');

const nombre = z.string().trim().min(2, 'El nombre es muy corto').max(80, 'El nombre puede tener hasta 80 caracteres');

const caducidadLinkMin = z.number().int().min(5).max(7 * 24 * 60).nullable().optional();

const sitioCrearSchema = z.object({ clave, nombre, url });
const sitioEditarSchema = z.object({ nombre, url });

const servicioBase = {
    nombre,
    descripcion: z.string().trim().max(255).optional().default(''),
    precio,
    caducidadLinkMin,
};

const servicioEditarSchema = z.object(servicioBase);

const servicioCrearSchema = z

    .object({   
        ...servicioBase,
        clave,
        tipoCobro: z.enum(['unico', 'recurrente']),
        periodicidad: z.enum(['mensual']).nullable().optional(),
        // null/ausente = "hasta que se cancele". Con duración fija: de 2 a 60 cobros.
        ciclos: z.number().int().min(2, 'Mínimo 2 cobros').max(60, 'Máximo 60 cobros').nullable().optional(),
    })
    
    .superRefine((d, ctx) => {
        if (d.tipoCobro === 'unico') {
            if (d.periodicidad) ctx.addIssue({ code: 'custom', path: ['periodicidad'], message: 'Un servicio de pago único no tiene periodicidad' });
            if (d.ciclos) ctx.addIssue({ code: 'custom', path: ['ciclos'], message: 'Un servicio de pago único no tiene número de cobros' });
        } else if (!d.periodicidad) {
            ctx.addIssue({ code: 'custom', path: ['periodicidad'], message: 'Elige la periodicidad del cobro' });
        }
    });

const activoSchema = z.object({ activo: z.boolean() });

module.exports = {
    sitioCrearSchema,
    sitioEditarSchema,
    servicioCrearSchema,
    servicioEditarSchema,
    activoSchema,
};