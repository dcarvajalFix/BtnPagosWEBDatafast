(function () {
    'use strict';

    const { el } = Panel;
    const $ = (id) => document.getElementById(id);
    let SERVICIOS = []; // servicios que se pueden vender, con el nombre de su sitio
    let ultimoLink = null; // datos del último link generado, para armar el mensaje

    function servicioElegido() {
        return SERVICIOS.find((s) => String(s.id) === $('servicio').value) || null;
    }

    function pintarResumen() {
        const s = servicioElegido();
        const resumen = $('resumenServicio');
        resumen.textContent = '';
        if (!s) return;
        resumen.appendChild(el('div', { class: 'precio', text: '$' + s.precio + ' ' + s.moneda }));
        resumen.appendChild(el('div', { text: s.nombre + ' · ' + s.sitioNombre }));
        if (s.descripcion) resumen.appendChild(el('div', { class: 'sub', text: s.descripcion }));
        pintarCaducidadBase();
    }

    /** El texto de la opción vacía dice qué caducidad se usará si no eliges otra. */
    function pintarCaducidadBase() {
        const base = $('opcionCaducidadBase');
        const s = $('origen').value === 'catalogo' ? servicioElegido() : null;
        base.textContent = s && s.caducidadLinkMin
            ? 'La del servicio (' + Panel.etiquetaMinutos(s.caducidadLinkMin) + ')'
            : 'Predeterminada del sistema';
    }

    function pintarOrigen() {
        const catalogo = $('origen').value === 'catalogo';
        $('bloqueCatalogo').classList.toggle('oculto', !catalogo);
        $('bloqueLibre').classList.toggle('oculto', catalogo);
        $('monto').required = !catalogo;
        pintarResumen();
        pintarCaducidadBase();
    }

    async function cargarCatalogo() {
        // Si el catálogo no responde, el formulario sigue sirviendo con monto libre.
        try {
            const datos = await Panel.api('/api/catalogo');
            const select = $('servicio');
            select.textContent = '';
            SERVICIOS = [];

            for (const sitio of datos.sitios) {
                if (!sitio.activo) continue;
                const servicios = sitio.servicios.filter((s) => s.activo);
                if (servicios.length === 0) continue;

                const grupo = el('optgroup', { label: sitio.nombre });
                for (const s of servicios) {
                    const vendible = s.tipoCobro === 'unico';
                    if (vendible) SERVICIOS.push({ ...s, sitioNombre: sitio.nombre });
                    grupo.appendChild(el('option', {
                        value: String(s.id),
                        disabled: !vendible,
                        text: s.nombre + ' — $' + s.precio + (vendible ? '' : ' / mes (recurrente: aún no disponible)'),
                    }));
                }
                select.appendChild(grupo);
            }

            if (SERVICIOS.length > 0) {
                const primero = select.querySelector('option:not([disabled])');
                if (primero) select.value = primero.value;
                $('campoOrigen').classList.remove('oculto');
                $('origen').value = 'catalogo';
                pintarOrigen();
            }
        } catch (_) { /* sin catálogo: solo monto libre */ }
    }

    $('origen').addEventListener('change', pintarOrigen);
    $('servicio').addEventListener('change', pintarResumen);

    $('formLink').addEventListener('submit', async (e) => {
        e.preventDefault();
        Panel.ocultar($('mensaje'));
        $('resultado').classList.add('oculto');
        $('btnGenerar').disabled = true;

        try {
            // Sin API key: la autorización es la sesión del usuario.
            const cuerpo = $('origen').value === 'catalogo' && servicioElegido()
                ? { servicioId: servicioElegido().id }
                : { monto: $('monto').value, descripcion: $('descripcion').value };
            if ($('caducidad').value) cuerpo.ttlMinutos = parseInt($('caducidad').value, 10);

            const datos = await Panel.api('/api/payment/crear-link', { method: 'POST', body: cuerpo });

            ultimoLink = datos;

            $('textoExpira').textContent = 'Link generado. Expira: ' + new Date(datos.expiraEn).toLocaleString('es-EC');
            $('linkGenerado').value = datos.link;
            $('btnAbrir').href = datos.link;
            $('resultado').classList.remove('oculto');
            $('linkGenerado').select();
        } catch (err) {
            if (err.estado !== 401) Panel.mostrar($('mensaje'), 'error', err.mensaje);
        } finally {
            $('btnGenerar').disabled = false;
        }
    });

    $('btnCopiar').addEventListener('click', (e) => {
        if (!ultimoLink) return;
        Panel.copiar(MensajeCobro.construir({
            motivo: ultimoLink.descripcion,
            monto: ultimoLink.monto,
            modalidad: ultimoLink.modalidad,
            creadoEn: ultimoLink.creadoEn,
            expiraEn: new Date(ultimoLink.expiraEn).getTime(),
            link: ultimoLink.link,
        }), e.currentTarget);
    });
    $('btnCopiarLink').addEventListener('click', (e) => Panel.copiar($('linkGenerado').value, e.currentTarget));

    Panel.iniciar({ permiso: 'link:crear' }).then(() => cargarCatalogo()).catch(() => {});
})();