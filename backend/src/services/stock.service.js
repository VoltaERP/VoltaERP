import { Op } from 'sequelize';
import db from '../config/db.js';
import { Producto, MovimientoStock } from '../models/index.js';

// Servicio de stock: es el ÚNICO sitio desde el que se debe cambiar stockActual.
// Lo usarán el ajuste manual, la emisión y anulación de facturas y la recepción de compras.

const cantidad_Maxima = 99999999;

// Signo que debe tener la cantidad según el tipo de movimiento.
// AJUSTE y ANULACION no aparecen porque pueden sumar o restar.
const signo_Por_Tipo = { COMPRA: 1, VENTA: -1 };

// Error con código HTTP, para que el errorHandler devuelva ese estado y no un 500
const crearError = (statusCode, mensaje) => Object.assign(new Error(mensaje), { statusCode });

const esIdValido = (valor) => Number.isInteger(valor) && valor > 0;

const validarMovimiento = ({ productoId, cantidad, tipo, usuarioId }) => {
    if (!esIdValido(productoId)) return 'productoId debe ser un id válido';
    if (!esIdValido(usuarioId)) return 'usuarioId debe ser un id válido';
    if (!MovimientoStock.getAttributes().tipo.values.includes(tipo)) {
        return 'El tipo de movimiento no es válido';
    }
    if (!Number.isInteger(cantidad) || cantidad === 0 || Math.abs(cantidad) > cantidad_Maxima) {
        return 'La cantidad debe ser un número entero distinto de 0';
    }
    if (signo_Por_Tipo[tipo] && Math.sign(cantidad) !== signo_Por_Tipo[tipo]) {
        return `La cantidad de un movimiento de ${tipo} debe ser ${signo_Por_Tipo[tipo] > 0 ? 'positiva' : 'negativa'}`;
    }
    return null;
};

/**
 * Registra un movimiento y actualiza stockActual en la misma transacción: o se guardan los dos, o ninguno.
 *
 * - cantidad: positiva si entra stock, negativa si sale.
 * - transaction: la transacción de quien llama (por ejemplo, al emitir una factura). Si no se pasa, se abre una propia.
 *
 * Si hay varias líneas, conviene llamarla en orden de productoId para evitar bloqueos cruzados (deadlocks).
 * Los servicios (esServicio) no tienen stock: quien llama debe saltárselos.
 *
 * Lanza un error con statusCode 400 (datos no válidos), 404 (no existe el producto) o 409 (falta stock).
 */
export const registrarMovimiento = async (datos, { transaction } = {}) => {
    const errorValidacion = validarMovimiento(datos);
    if (errorValidacion) throw crearError(400, errorValidacion);

    const { productoId, cantidad, tipo, motivo, usuarioId, origenTipo, origenId } = datos;

    const ejecutar = async (t) => {
        // Comprobamos y cambiamos el stock en una sola sentencia UPDATE. Si primero leyéramos el stock y luego
        // lo guardáramos, dos ventas a la vez podrían llevarse la misma última unidad.
        // cantidad ya está validada como entero, por eso es seguro ponerla en el literal.
        const [filasModificadas] = await Producto.update(
            { stockActual: db.literal(`"stockActual" + (${cantidad})`) },
            {
                where: {
                    id: productoId,
                    esServicio: false,
                    ...(cantidad < 0 && { stockActual: { [Op.gte]: -cantidad } })
                },
                transaction: t
            }
        );

        // Si no se ha modificado ninguna fila, averiguamos el motivo para dar un error claro
        if (filasModificadas === 0) {
            const producto = await Producto.findByPk(productoId, { transaction: t });
            if (!producto) throw crearError(404, 'Producto no encontrado');
            if (producto.esServicio) throw crearError(400, `"${producto.nombre}" es un servicio y no tiene stock`);
            throw crearError(409, `Stock insuficiente de "${producto.nombre}": hay ${producto.stockActual} y se necesitan ${-cantidad}`);
        }

        return MovimientoStock.create(
            { productoId, cantidad, tipo, motivo, usuarioId, origenTipo, origenId },
            { transaction: t }
        );
    };

    return transaction ? ejecutar(transaction) : db.transaction(ejecutar);
};
