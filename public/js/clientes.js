(function () {
    'use strict';

    const { el, api, formatearFecha } = Panel;
    const $ = (id) => document.getElementById(id);
    let pagina = 1;
    let busqueda = '';
    let puedeEditar = false;

    /* ------------------------------ Diálogo genérico ------------------------------ */

    const dialogo = $('dialogo');
    let alConfirmar = null;

    function abrirDialogo({ titulo, cuerpo, textoConfirmar, soloCerrar, onConfirmar }) {
        $('dlgTitulo').textContent = titulo;
        $('dlgCuerpo').textContent = '';
        $('dlgCuerpo').appendChild(cuerpo);
        Panel.ocultar($('dlgError'));

        const confirmar = $('dlgConfirmar');
        confirmar.textContent = textoConfirmar || 'Guardar';
        confirmar.disabled = false;
        confirmar.classList.toggle('oculto', !!soloCerrar);
        $('dlgCancelar').textContent = soloCerrar ? 'Cerrar' : 'Cancelar';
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

    function campo(etiqueta, input) {
        return el('div', { class: 'campo' }, el('label', { text: etiqueta }), input);
    }

    const nombreCompleto = (c) => [c.nombre, c.segundoNombre, c.apellido].filter(Boolean).join(' ');

    /* ------------------------------ Editar ------------------------------ */

    function dialogoEditar(c) {
        const nombre = el('input', { type: 'text', maxlength: 48, value: c.nombre });
        const segundo = el('input', { type: 'text', maxlength: 50, value: c.segundoNombre });
        const apellido = el('input', { type: 'text', maxlength: 48, value: c.apellido });
        const email = el('input', { type: 'email', maxlength: 128, value: c.email });
        const telefono = el('input', { type: 'tel', maxlength: 25, value: c.telefono });
        const direccion = el('input', { type: 'text', maxlength: 100, value: c.direccion });

        const form = el('form', { novalidate: true },
            el('p', { class: 'ayuda', text: 'Cédula: ' + c.identificacion + ' (no se puede cambiar).' }),
            el('div', { class: 'dos-columnas' }, campo('Nombre', nombre), campo('Segundo nombre', segundo)),
            campo('Apellido', apellido), campo('Correo', email), campo('Teléfono', telefono), campo('Dirección', direccion)
        );
        form.addEventListener('submit', (e) => { e.preventDefault(); $('dlgConfirmar').click(); });

        abrirDialogo({
            titulo: 'Corregir datos de ' + nombreCompleto(c),
            cuerpo: form,
            onConfirmar: async () => {
                await api('/api/clientes/' + c.id, {
                    method: 'PUT',
                    body: {
                        nombre: nombre.value, segundoNombre: segundo.value, apellido: apellido.value,
                        email: email.value, telefono: telefono.value, direccion: direccion.value,
                    },
                });
                dialogo.close();
                Panel.mostrar($('mensaje'), 'ok', 'Datos actualizados.');
                await cargar();
            },
        });
    }

    /* ------------------------------ Pagos del cliente ------------------------------ */

    async function dialogoPagos(c) {
        const lista = el('div', null, el('p', { class: 'ayuda', text: 'Cargando...' }));
        abrirDialogo({ titulo: 'Pagos de ' + nombreCompleto(c), soloCerrar: true, cuerpo: lista });
        try {
            const datos = await api('/api/admin/transacciones?clienteId=' + c.id + '&porPagina=50');
            lista.textContent = '';
            if (datos.ordenes.length === 0) {
                lista.appendChild(el('p', { class: 'ayuda', text: 'Todavía no tiene pagos.' }));
                return;
            }
            for (const o of datos.ordenes) {
                lista.appendChild(el('div', { class: 'fila-sesion' },
                    el('div', null,
                        el('strong', { text: o.descripcion || 'Pago' }),
                        el('p', { class: 'ayuda', text: formatearFecha(o.creadoEn) + (o.sitioNombre ? ' · ' + o.sitioNombre : '') })
                    ),
                    el('div', { style: 'text-align:right' },
                        el('div', { text: '$' + o.monto }),
                        el('span', { class: 'badge badge-' + o.estado, text: o.estado }))
                ));
            }
            if (datos.total > datos.ordenes.length) {
                lista.appendChild(el('p', { class: 'ayuda', text: 'Se muestran los 50 más recientes de ' + datos.total + '.' }));
            }
        } catch (err) {
            lista.textContent = '';
            lista.appendChild(el('div', { class: 'mensaje error', text: err.mensaje || 'No se pudieron cargar los pagos.' }));
        }
    }

    /* ------------------------------ Lista ------------------------------ */

    async function cargar() {
        $('cargando').classList.remove('oculto');
        $('tabla').classList.add('oculto');
        $('vacio').classList.add('oculto');
        $('paginacion').classList.add('oculto');

        const params = new URLSearchParams({ pagina, porPagina: 25 });
        if (busqueda) params.set('q', busqueda);

        try {
            const datos = await api('/api/clientes?' + params);
            $('cargando').classList.add('oculto');
            if (datos.clientes.length === 0) {
                $('vacio').classList.remove('oculto');
                return;
            }

            const filas = datos.clientes.map((c) => el('tr', null,
                el('td', { text: nombreCompleto(c) }),
                el('td', null, el('code', { text: c.identificacion })),
                el('td', { text: c.email }),
                el('td', { text: c.telefono }),
                el('td', { text: formatearFecha(c.creadoEn) }),
                el('td', { class: 'acciones' },
                    el('button', { type: 'button', class: 'secundario', text: 'Ver pagos', onclick: () => dialogoPagos(c) }),
                    puedeEditar ? el('button', { type: 'button', class: 'secundario', text: 'Corregir datos', onclick: () => dialogoEditar(c) }) : null)
            ));
            $('cuerpoTabla').replaceChildren(...filas);
            $('infoPagina').textContent = 'Página ' + datos.pagina + ' de ' + datos.totalPaginas + ' (' + datos.total + ' en total)';
            $('btnAnterior').disabled = datos.pagina <= 1;
            $('btnSiguiente').disabled = datos.pagina >= datos.totalPaginas;
            $('tabla').classList.remove('oculto');
            $('paginacion').classList.remove('oculto');
        } catch (err) {
            $('cargando').textContent = err.mensaje || 'Error al cargar los clientes.';
        }
    }

    $('formBuscar').addEventListener('submit', (e) => { e.preventDefault(); busqueda = $('buscar').value.trim(); pagina = 1; cargar(); });
    $('btnAnterior').addEventListener('click', () => { if (pagina > 1) { pagina -= 1; cargar(); } });
    $('btnSiguiente').addEventListener('click', () => { pagina += 1; cargar(); });

    Panel.iniciar({ permiso: 'clientes:ver' })
        .then((sesion) => { puedeEditar = sesion.permisos.includes('clientes:gestionar'); return cargar(); })
        .catch(() => {});
})();