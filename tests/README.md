# Pruebas de caja blanca

Se ejecutan con el runner nativo de Node (`node:test`, sin librerías de pruebas)
y la cobertura la mide `c8` (usa el motor V8, no modifica tu código).

```bash
npm install            # instala c8 (devDependency)
npm test               # corre las pruebas
npm run test:cobertura # corre las pruebas + reporte de cobertura
```

El reporte HTML queda en `coverage/index.html` (abre ese archivo en el navegador:
las líneas en rojo son las que ninguna prueba ejecutó).

## Qué mide cada número

| Columna del reporte | Criterio de caja blanca |
|---|---|
| `% Stmts` / `% Lines` | **Cobertura de sentencias**: cada instrucción se ejecutó al menos una vez |
| `% Branch` | **Cobertura de decisiones**: cada `if`, `?:`, `&&`, `\|\|`, `switch` y `catch` se recorrió por su lado verdadero y por el falso |
| `% Funcs` | Cada función fue llamada al menos una vez |

## Seguridad de las pruebas

Cada archivo corre en su propio proceso con **una base SQLite temporal** y un
**Datafast falso** local (`tests/helpers/entorno.js`). Nunca se toca tu base real
ni el Datafast real, y no hace falta tu `.env`.

## Archivos

| Archivo | Qué cubre |
|---|---|
| `unitarias.test.js` | Funciones puras: validadores, permisos, dispositivo, servicio Datafast, eventos, middlewares |
| `payment.test.js` | Flujo completo de pago: crear link, checkout, verificar, anular, catálogo, estados |
| `panel.test.js` | Login, sesiones, usuarios, roles, catálogo, clientes, páginas y API del panel |
| `config.test.js` | Variables de entorno (arranque fallido), producción, CORS, aislamiento de módulos |
| `defensivas.test.js` | Caminos de error raros (base caída, carreras, fallos de librería) con stubs |