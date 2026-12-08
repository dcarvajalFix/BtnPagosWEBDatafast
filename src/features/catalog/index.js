/*
  MÓDULO: catalog
  ----------------
  Sitios y servicios (precios, descripciones, tipo de cobro). Publica en
  app.locals.catalogo la función que usa el módulo de pagos para generar un
  link a partir de un servicio, sin importar archivos internos de este módulo.
  Si este módulo cae, los links con monto libre siguen funcionando.
*/

const store = require('./catalogStore');
const crearRouter = require('./catalogRoutes');


function montar(app) {
    if (!app.locals.auth) throw new Error('El módulo auth no está disponible');

    app.locals.catalogo = {
        resolverParaVenta: store.resolverParaVenta,
        resolverPorClaves: store.resolverPorClaves,
    };

    app.use('/api/catalogo', crearRouter(app.locals.auth));

    
}

module.exports = { montar };