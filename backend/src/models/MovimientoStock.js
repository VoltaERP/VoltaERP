import { DataTypes } from 'sequelize';
import db from '../config/db.js';

const MovimientoStock = db.define('MovimientoStock', {
    id: {
        type: DataTypes.INTEGER,
        primaryKey: true,
        autoIncrement: true
    },
    cantidad: {
        type: DataTypes.INTEGER,
        allowNull: false // Positiva (entrada/compra) o negativa (salida/venta)
    },
    tipo: {
        type: DataTypes.ENUM('COMPRA', 'VENTA', 'AJUSTE', 'ANULACION'),
        allowNull: false
    },
    motivo: {
        type: DataTypes.STRING,
        allowNull: true // Ej: "Venta factura F-2026-001", "Rotura de stock", "Recepción pedido P-12"
    },
    fecha: {
        type: DataTypes.DATE,
        defaultValue: DataTypes.NOW
    },
    // Referencia lógica al documento origen (sin clave foránea estricta porque apunta a varias tablas distintas)
    origenTipo: {
        type: DataTypes.ENUM('FACTURA', 'PEDIDO_COMPRA', 'AJUSTE'),
        allowNull: true
    },
    origenId: {
        type: DataTypes.INTEGER,
        allowNull: true
    }
});

// Los movimientos solo se insertan. Para corregir uno, se registra otro movimiento inverso.
const impedirCambios = () => {
    throw new Error('Los movimientos de stock no se pueden editar ni borrar');
};
for (const hook of ['beforeUpdate', 'beforeBulkUpdate', 'beforeUpsert', 'beforeDestroy', 'beforeBulkDestroy']) {
    MovimientoStock.addHook(hook, impedirCambios);
}

export default MovimientoStock;