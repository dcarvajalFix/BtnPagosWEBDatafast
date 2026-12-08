(function () {
    'use strict';

    const { el, api } = Panel;
    const $ = (id) => document.getElementById(id);
    let puedeGestionar = false;

    /* ------------------------------ Diálogo genérico ------------------------------ */

    const dialogo = $('dialogo');
    let alConfirmar = null;

    function abrirDialogo({ titulo, cuerpo, textoConfirmar, peligro, onConfirmar }) {
        $('dlgTitulo').textContent = titulo;
        $('dlgCuerpo').textContent = '';
        $('dlgCuerpo').appendChild(cuerpo);
        Panel.ocultar($('dlgError'));

        const confirmar = $('dlgConfirmar');
        confirmar.textContent = textoConfirmar || 'Guardar';
        confirmar.className = peligro ? 'peligro' : 'primario';
        confirmar.disabled = false;
        alConfirmar = onConfirmar || null;
        if (!dialogo.open) dialogo.showModal();
    }

    $('dlgCancelar').addEventListener('click', () => dialogo.close());

    $('dlgConfirmar').addEventListener('click', async () => {
        if (!alConfirmar) return;
        const boton = $('dlgConfirmar');
        boton.disabled = true;
        Panel.ocultar($('dlgError'));
        try {
            await alConfirmar();
        } catch (err) {
            if (err.estado !== 401) Panel.mostrar($('dlgError'), 'error', err.mensaje || 'No se pudo completar la acción');
            boton.disabled = false;
        }
    });

    /** Formulario dentro del diálogo: Enter guarda. */
    function formulario(...hijos) {
        const f = el('form', { novalidate: true }, ...hijos);
        f.addEventListener('submit', (e) => { e.preventDefault(); $('dlgConfirmar').click(); });
        return f;
    }

    function campo(etiqueta, input, ayuda) {
        return el('div', { class: 'campo' }, el('label', { text: etiqueta }), input, ayuda ? el('p', { class: 'ayuda', text: ayuda }) : null);
    }

    function selectCaducidad(valorActual, textoVacio) {
        return el('select', null,
            el('option', { value: '', text: textoVacio }),
            Panel.CADUCIDADES.map(([min, texto]) => el('option', { value: String(min), text: texto, selected: min === valorActual }))
        );
    }

    /* ------------------------------ Etiquetas ------------------------------ */

    function etiquetaCobro(s) {
        if (s.tipoCobro === 'unico') return 'Pago único';
        const cuando = s.ciclos ? s.ciclos + ' cobros' : 'hasta cancelar';
        return 'Mensual · ' + cuando;
    }

    function etiquetaPrecio(s) {
        return '$' + s.precio + (s.tipoCobro === 'recurrente' ? ' / mes' : '');
    }

    /* ------------------------------ Sitios ------------------------------ */

    function dialogoSitio(sitio) {
        const editando = !!sitio;
        const clave = el('input', { type: 'text', maxlength: 40, placeholder: 'ej: fixgym', autocapitalize: 'none', autocomplete: 'off' });
        const nombre = el('input', { type: 'text', maxlength: 80, placeholder: 'ej: FixGym', value: editando ? sitio.nombre : '' });
        const url = el('input', { type: 'url', maxlength: 200, placeholder: 'https://...', value: editando ? sitio.url : '' });

        abrirDialogo({
            titulo: editando ? 'Editar sitio' : 'Nuevo sitio',
            cuerpo: formulario(
                editando
                    ? campo('Clave', el('input', { type: 'text', value: sitio.clave, disabled: true }), 'La clave no se puede cambiar: se usará en los botones de pago de la página.')
                    : campo('Clave', clave, 'Letras minúsculas, números y guiones. No se podrá cambiar después.'),
                campo('Nombre', nombre),
                campo('Dirección de la página (opcional)', url)
            ),
            onConfirmar: async () => {
                const cuerpo = { nombre: nombre.value, url: url.value };
                if (editando) await api('/api/catalogo/sitios/' + sitio.id, { method: 'PUT', body: cuerpo });
                else await api('/api/catalogo/sitios', { method: 'POST', body: { ...cuerpo, clave: clave.value } });
                dialogo.close();
                Panel.mostrar($('mensaje'), 'ok', editando ? 'Sitio actualizado.' : 'Sitio creado. Ahora agrégale sus servicios.');
                await cargar();
            },
        });
    }

    function dialogoActivoSitio(sitio, activar) {
        abrirDialogo({
            titulo: (activar ? 'Activar ' : 'Desactivar ') + sitio.nombre,
            textoConfirmar: activar ? 'Activar' : 'Desactivar',
            peligro: !activar,
            cuerpo: el('p', { text: activar
                ? 'Sus servicios activos volverán a poder venderse.'
                : 'Ninguno de sus servicios se podrá vender mientras esté desactivado. Los pagos ya hechos no se tocan.' }),
            onConfirmar: async () => {
                await api('/api/catalogo/sitios/' + sitio.id + '/activo', { method: 'PATCH', body: { activo: activar } });
                dialogo.close();
                Panel.mostrar($('mensaje'), 'ok', 'Sitio ' + (activar ? 'activado.' : 'desactivado.'));
                await cargar();
            },
        });
    }

    /* ------------------------------ Servicios ------------------------------ */

    function dialogoServicio(sitio, servicio) {
        const editando = !!servicio;
        const clave = el('input', { type: 'text', maxlength: 40, placeholder: 'ej: plan-mensual', autocapitalize: 'none', autocomplete: 'off' });
        const nombre = el('input', { type: 'text', maxlength: 80, value: editando ? servicio.nombre : '' });
        const descripcion = el('input', { type: 'text', maxlength: 255, value: editando ? servicio.descripcion : '' });
        const precio = el('input', { type: 'number', min: '0.01', max: '5000', step: '0.01', value: editando ? servicio.precio : '' });
        const caducidad = selectCaducidad(editando ? servicio.caducidadLinkMin : null, 'La predeterminada del sistema');

        const tipo = el('select', null,
            el('option', { value: 'unico', text: 'Pago único' }),
            el('option', { value: 'recurrente', text: 'Recurrente (mensual)' })
        );
        const duracion = el('select', null,
            el('option', { value: 'indefinida', text: 'Hasta que se cancele' }),
            el('option', { value: 'fija', text: 'Duración fija' })
        );
        const ciclos = el('input', { type: 'number', min: '2', max: '60', step: '1', value: '6' });
        const bloqueRecurrente = el('div', { class: 'oculto' },
            el('div', { class: 'aviso-info', text: 'Los servicios recurrentes ya se pueden configurar, pero todavía no se pueden vender: se activarán cuando Datafast habilite los cobros automáticos.' }),
            campo('Cada cuánto se cobra', el('select', { disabled: true }, el('option', { text: 'Cada mes' }))),
            campo('Duración', duracion),
            campo('Número de cobros', ciclos, 'De 2 a 60 cobros. El precio es el mismo en cada cobro.')
        );
        const bloqueCiclos = bloqueRecurrente.children[3];

        function pintarTipo() {
            bloqueRecurrente.classList.toggle('oculto', tipo.value !== 'recurrente');
            bloqueCiclos.classList.toggle('oculto', duracion.value !== 'fija');
        }
        tipo.addEventListener('change', pintarTipo);
        duracion.addEventListener('change', pintarTipo);

        const bloqueTipo = editando
            ? campo('Tipo de cobro', el('input', { type: 'text', disabled: true, value: etiquetaCobro(servicio) }), 'El tipo de cobro no se puede cambiar. Si necesitas otro, crea un servicio nuevo.')
            : el('div', null, campo('Tipo de cobro', tipo), bloqueRecurrente);

        abrirDialogo({
            titulo: editando ? 'Editar servicio' : 'Nuevo servicio en ' + sitio.nombre,
            cuerpo: formulario(
                editando
                    ? campo('Clave', el('input', { type: 'text', value: servicio.clave, disabled: true }), 'La clave no se puede cambiar.')
                    : campo('Clave', clave, 'Letras minúsculas, números y guiones. No se podrá cambiar después.'),
                campo('Nombre', nombre),
                campo('Descripción (opcional)', descripcion),
                campo('Precio (USD)', precio),
                bloqueTipo,
                campo('Caducidad del link', caducidad, 'Cuánto tiempo queda vigente un link de este servicio. Al generarlo se puede cambiar.')
            ),
            onConfirmar: async () => {
                const cuerpo = {
                    nombre: nombre.value,
                    descripcion: descripcion.value,
                    precio: precio.value,
                    caducidadLinkMin: caducidad.value ? parseInt(caducidad.value, 10) : null,
                };
                if (editando) {
                    await api('/api/catalogo/servicios/' + servicio.id, { method: 'PUT', body: cuerpo });
                } else {
                    cuerpo.clave = clave.value;
                    cuerpo.tipoCobro = tipo.value;
                    if (tipo.value === 'recurrente') {
                        cuerpo.periodicidad = 'mensual';
                        cuerpo.ciclos = duracion.value === 'fija' ? parseInt(ciclos.value, 10) : null;
                    }
                    await api('/api/catalogo/sitios/' + sitio.id + '/servicios', { method: 'POST', body: cuerpo });
                }
                dialogo.close();
                Panel.mostrar($('mensaje'), 'ok', editando ? 'Servicio actualizado.' : 'Servicio creado.');
                await cargar();
            },
        });
        pintarTipo();
    }

    function dialogoActivoServicio(servicio, activar) {
        abrirDialogo({
            titulo: (activar ? 'Activar ' : 'Desactivar ') + servicio.nombre,
            textoConfirmar: activar ? 'Activar' : 'Desactivar',
            peligro: !activar,
            cuerpo: el('p', { text: activar
                ? 'El servicio volverá a poder venderse.'
                : 'Dejará de poder venderse y los empleados ya no lo verán al generar links. Los pagos ya hechos no se tocan.' }),
            onConfirmar: async () => {
                await api('/api/catalogo/servicios/' + servicio.id + '/activo', { method: 'PATCH', body: { activo: activar } });
                dialogo.close();
                Panel.mostrar($('mensaje'), 'ok', 'Servicio ' + (activar ? 'activado.' : 'desactivado.'));
                await cargar();
            },
        });
    }

        /* ------------------------------ Botón de pago ------------------------------ */

    const COLORES_BOTON = [
        ['#1565c0', 'Azul'],
        ['#2e7d32', 'Verde'],
        ['#c62828', 'Rojo'],
        ['#212121', 'Negro'],
    ];

    /** HTML listo para pegar en otra página. Todo va en línea: esa página no necesita cargar nada nuestro. */
    function htmlBoton(url, texto, color) {
        const estilo = 'display:inline-block;padding:12px 24px;background:' + color + ';color:#ffffff;'
            + 'font-family:Arial,sans-serif;font-size:16px;font-weight:bold;text-decoration:none;border-radius:6px';
        const seguro = texto.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
        return '<a href="' + url + '" rel="noopener" style="' + estilo + '">' + seguro + '</a>';
    }

    function dialogoBoton(sitio, servicio) {
        const url = window.location.origin + '/comprar/' + sitio.clave + '/' + servicio.clave;
        const texto = el('input', { type: 'text', maxlength: '40', value: 'Pagar $' + servicio.precio });
        const color = el('select', null, COLORES_BOTON.map(([valor, nombre]) => el('option', { value: valor, text: nombre })));
        const codigo = el('textarea', { rows: '5', readonly: true, style: 'width:100%;font-family:monospace;font-size:12px' });
        const vista = el('div', { style: 'padding:16px;background:#f5f5f5;border-radius:6px;text-align:center' });

        function actualizar() {
            const t = texto.value.trim() || 'Pagar';
            codigo.value = htmlBoton(url, t, color.value);
            vista.textContent = '';
            vista.appendChild(el('span', { text: t, style: 'display:inline-block;padding:12px 24px;background:' + color.value + ';color:#fff;font-weight:bold;border-radius:6px' }));
        }
        texto.addEventListener('input', actualizar);
        color.addEventListener('change', actualizar);
        actualizar();

        abrirDialogo({
            titulo: 'Botón de pago · ' + servicio.nombre,
            textoConfirmar: 'Cerrar',
            onConfirmar: async () => dialogo.close(),
            cuerpo: el('div', null,
                el('p', { class: 'ayuda', text: 'Pega este botón en la página de ' + sitio.nombre + '. Cada clic crea un pago nuevo con el precio actual del catálogo ($' + servicio.precio + '); si cambias el precio aquí, el botón no hay que tocarlo.' }),
                campo('Texto del botón', texto),
                campo('Color', color),
                el('div', { class: 'campo' }, el('label', { text: 'Vista previa' }), vista),
                el('div', { class: 'campo' }, el('label', { text: 'Código HTML' }), codigo,
                    el('button', { type: 'button', class: 'secundario', text: 'Copiar código', onclick: (e) => Panel.copiar(codigo.value, e.currentTarget) })),
                el('div', { class: 'campo' }, el('label', { text: 'Solo el enlace' }),
                    el('code', { text: url, style: 'word-break:break-all' }),
                    el('button', { type: 'button', class: 'secundario', text: 'Copiar enlace', onclick: (e) => Panel.copiar(url, e.currentTarget) }))
            ),
        });
    }

    /* ------------------------------ Pintado ------------------------------ */

        function filaServicio(sitio, s) {
        return el('tr', null,
            el('td', null, s.nombre, el('div', { class: 'sub', text: s.clave + (s.descripcion ? ' · ' + s.descripcion : '') })),
            el('td', { text: etiquetaCobro(s) }),
            el('td', { text: etiquetaPrecio(s) }),
            el('td', { text: s.caducidadLinkMin ? Panel.etiquetaMinutos(s.caducidadLinkMin) : 'Predeterminada' }),
            el('td', null, el('span', { class: 'badge ' + (s.activo ? 'badge-activo' : 'badge-inactivo'), text: s.activo ? 'Activo' : 'Inactivo' })),
            el('td', { class: 'acciones' },
                s.tipoCobro === 'unico' && s.activo
                    ? el('button', { type: 'button', class: 'secundario', text: 'Botón de pago', onclick: () => dialogoBoton(sitio, s) })
                    : null,
                puedeGestionar ? el('button', { type: 'button', class: 'secundario', text: 'Editar', onclick: () => dialogoServicio(sitio, s) }) : null,
                puedeGestionar
                    ? (s.activo
                        ? el('button', { type: 'button', class: 'peligro', text: 'Desactivar', onclick: () => dialogoActivoServicio(s, false) })
                        : el('button', { type: 'button', class: 'secundario', text: 'Activar', onclick: () => dialogoActivoServicio(s, true) }))
                    : null)
        );
    }

    function tarjetaSitio(sitio) {
        const cabecera = el('div', { class: 'sitio-cabecera' },
            el('h2', { text: sitio.nombre }),
            el('span', { class: 'badge ' + (sitio.activo ? 'badge-activo' : 'badge-inactivo'), text: sitio.activo ? 'Activo' : 'Inactivo' }),
            el('code', { text: sitio.clave }),
            sitio.url ? el('a', { href: sitio.url, target: '_blank', rel: 'noopener', text: sitio.url }) : null,
            puedeGestionar
                ? el('div', { class: 'acciones-sitio' },
                    el('button', { type: 'button', class: 'primario', style: 'padding:8px 12px;font-size:13px', text: '+ Servicio', onclick: () => dialogoServicio(sitio) }),
                    el('button', { type: 'button', class: 'secundario', text: 'Editar sitio', onclick: () => dialogoSitio(sitio) }),
                    sitio.activo
                        ? el('button', { type: 'button', class: 'peligro', text: 'Desactivar', onclick: () => dialogoActivoSitio(sitio, false) })
                        : el('button', { type: 'button', class: 'secundario', text: 'Activar', onclick: () => dialogoActivoSitio(sitio, true) }))
                : null
        );

        const cuerpo = sitio.servicios.length === 0
            ? el('p', { class: 'sitio-vacio', text: 'Este sitio todavía no tiene servicios.' })
            : el('div', { class: 'tabla-scroll' }, el('table', null,
                el('thead', null, el('tr', null,
                    ['Servicio', 'Cobro', 'Precio', 'Caducidad del link', 'Estado', 'Acciones'].map((t) => el('th', { text: t })))),
                el('tbody', null, sitio.servicios.map((s) => filaServicio(sitio, s)))));

        return el('div', { class: 'tarjeta' }, cabecera, cuerpo);
    }

    async function cargar() {
        try {
            const datos = await api('/api/catalogo');
            puedeGestionar = datos.puedeGestionar;
            $('btnNuevoSitio').classList.toggle('oculto', !puedeGestionar);
            $('cargando').classList.add('oculto');

            const contenedor = $('sitios'); 
            contenedor.textContent = '';
            if (datos.sitios.length === 0) {
                contenedor.appendChild(el('div', { class: 'tarjeta' }, el('p', { class: 'sitio-vacio', text: puedeGestionar
                    ? 'Todavía no hay sitios. Crea el primero con "+ Nuevo sitio".'
                    : 'El catálogo todavía no tiene servicios disponibles.' })));
                return;
            }
            datos.sitios.forEach((s) => contenedor.appendChild(tarjetaSitio(s)));
            // Las tablas nuevas necesitan sus etiquetas para la vista de celular.
            document.dispatchEvent(new Event('tablas-nuevas'));
        } catch (err) {
            $('cargando').textContent = err.mensaje || 'Error al cargar el catálogo.';
        }
    }

    $('btnNuevoSitio').addEventListener('click', () => dialogoSitio(null));

    Panel.iniciar({ permiso: 'catalogo:ver' }).then(cargar).catch(() => {});
})();