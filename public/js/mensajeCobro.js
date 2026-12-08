/*
  MENSAJE DE COBRO
  -----------------
  Arma el texto que se copia para mandar el link por WhatsApp u otra
  mensajería. Es una función pura (no toca la página), así se puede probar
  desde Node y se usa igual en "Generar link" y en la tabla de transacciones.

  Para cambiar los textos fijos (saludo, seguridad, contacto) edita las
  constantes de abajo.
*/
(function (raiz, fabrica) {
    const api = fabrica();
    if (typeof module === 'object' && module.exports) module.exports = api;
    else raiz.MensajeCobro = api;
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    const SALUDO = '¡Hola! Aquí está tu link de cobro 💳';
    const SEGURIDAD = 'Pago seguro con tarjeta de crédito o débito, procesado por Datafast.';
    const CONTACTO = 'info@fixgroup.net';
    const ZONA = 'America/Guayaquil';
    const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto',
        'septiembre', 'octubre', 'noviembre', 'diciembre'];

    /** "8 de diciembre de 2026 a las 10:09 a. m." siempre en hora de Ecuador. */
    function fechaHora(ms) {
        const partes = {};
        new Intl.DateTimeFormat('en-US', {
            timeZone: ZONA, year: 'numeric', month: 'numeric', day: 'numeric',
            hour: 'numeric', minute: 'numeric', hourCycle: 'h23',
        }).formatToParts(new Date(ms)).forEach((p) => { partes[p.type] = p.value; });

        const hora24 = parseInt(partes.hour, 10) % 24;
        const hora12 = hora24 % 12 === 0 ? 12 : hora24 % 12;
        const sufijo = hora24 < 12 ? 'a. m.' : 'p. m.';
        const minuto = String(partes.minute).padStart(2, '0');
        return `${parseInt(partes.day, 10)} de ${MESES[parseInt(partes.month, 10) - 1]} de ${partes.year} a las ${hora12}:${minuto} ${sufijo}`;
    }

    function dinero(monto) {
        return '$' + Number(monto).toFixed(2);
    }

    /**
     * modalidad: { tipo: 'unico' } o
     *            { tipo: 'recurrente', ciclos: 6 | null }   (ciclos null = hasta cancelar)
     */
    function textoModalidad(modalidad) {
        if (!modalidad || modalidad.tipo !== 'recurrente') return 'Pago único';
        return modalidad.ciclos
            ? `Pago recurrente mensual · ${modalidad.ciclos} cobros`
            : 'Pago recurrente mensual · se cobra cada mes hasta que lo canceles';
    }

    function textoValor(monto, modalidad) {
        const base = dinero(monto) + (modalidad && modalidad.tipo === 'recurrente' ? ' por cada cobro' : '');
        return base + ' (IVA incluido)';
    }

    /**
     * datos: { motivo, monto, modalidad, creadoEn (ms), expiraEn (ms), link }
     */
    function construir(datos) {
        const lineas = [SALUDO, ''];
        const motivo = (datos.motivo || '').trim();
        if (motivo) lineas.push(`*Motivo:* ${motivo}`);
        lineas.push(`*Valor:* ${textoValor(datos.monto, datos.modalidad)}`);
        lineas.push(`*Modalidad:* ${textoModalidad(datos.modalidad)}`);
        lineas.push('');
        lineas.push(`⏳ Link generado el ${fechaHora(datos.creadoEn)}`);
        lineas.push(`El link estará disponible hasta ${fechaHora(datos.expiraEn)} para pagar; después de esa hora el link caduca y habrá que solicitar uno nuevo.`);
        lineas.push('');
        lineas.push('Paga aquí:');
        lineas.push(datos.link);
        lineas.push('');
        lineas.push(SEGURIDAD);
        lineas.push(`¿Dudas? Escríbenos a ${CONTACTO}`);
        return lineas.join('\n');
    }

    return { construir, fechaHora, textoModalidad };
});