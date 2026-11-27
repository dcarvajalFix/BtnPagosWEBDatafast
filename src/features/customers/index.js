/*
  MÓDULO: customers
  ------------------
  Clientes (quienes pagan). Publica en app.locals.clientes la función que usa
  el módulo de pagos para registrarlos al llegar al paso de pago. Si este
  módulo cae, el pago de los clientes sigue funcionando igual.
*/

const store = require('./customerStore');
const crearRouter = require('./customerRoutes');

function montar(app) {
    if (!app.locals.auth) throw new Error('El módulo auth no está disponible');

    app.locals.clientes = {
        registrarDesdeCheckout: store.registrarDesdeCheckout,
    };

    app.use('/api/clientes', crearRouter(app.locals.auth));
}

module.exports = { montar };