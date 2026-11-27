const express = require('express');
const controller = require('./catalogController');
const { limiteInterno } = require('../../core/middleware/rateLimit');

function crearRouter(auth) {
    const router = express.Router();
    const ver = auth.requirePermiso('catalogo:ver');
    const gestionar = auth.requirePermiso('catalogo:gestionar');

    router.use(limiteInterno);

    router.get('/', ver, controller.listar);
    router.post('/sitios', gestionar, controller.crearSitio);
    router.put('/sitios/:id', gestionar, controller.editarSitio);
    router.patch('/sitios/:id/activo', gestionar, controller.activarSitio);
    router.post('/sitios/:id/servicios', gestionar, controller.crearServicio);
    router.put('/servicios/:id', gestionar, controller.editarServicio);
    router.patch('/servicios/:id/activo', gestionar, controller.activarServicio);

    return router;
}

module.exports = crearRouter;