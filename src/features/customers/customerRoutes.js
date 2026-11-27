const express = require('express');
const controller = require('./customerController');
const { limiteInterno } = require('../../core/middleware/rateLimit');

function crearRouter(auth) {
    const router = express.Router();
    const ver = auth.requirePermiso('clientes:ver');
    const gestionar = auth.requirePermiso('clientes:gestionar');

    router.use(limiteInterno);

    router.get('/', ver, controller.listar);
    router.get('/:id', ver, controller.obtener);
    router.put('/:id', gestionar, controller.editar);

    return router;
}

module.exports = crearRouter;