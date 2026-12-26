// Pruebas del servicio de stock. Necesitan un PostgreSQL LOCAL y vacío, nunca la base de datos del equipo:
//   BD_URL_TEST=postgres://usuario:clave@localhost:5432/voltaerp_test
// Si no está definida, las pruebas se saltan.
import { test, describe, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import dotenv from 'dotenv';
dotenv.config({ path: '.env', quiet: true });

const urlTest = process.env.BD_URL_TEST;
if (urlTest && !['localhost', '127.0.0.1'].includes(new URL(urlTest).hostname)) {
    throw new Error('BD_URL_TEST debe apuntar a una base de datos local');
}

describe('registrarMovimiento', { skip: !urlTest && 'Falta BD_URL_TEST' }, () => {
    let db, Producto, MovimientoStock, registrarMovimiento, usuarioId, producto;

    before(async () => {
        // db.js lee BD_URL al importarse, por eso la cambiamos antes y usamos import dinámico
        process.env.BD_URL = urlTest;
        db = (await import('../src/config/db.js')).default;
        db.options.logging = false;
        const modelos = await import('../src/models/index.js');
        ({ Producto, MovimientoStock } = modelos);
        ({ registrarMovimiento } = await import('../src/services/stock.service.js'));
        await db.sync();
        const usuario = await modelos.Usuario.create({
            nombre: 'Prueba', email: `prueba${Date.now()}@voltaerp.test`, password: 'prueba123', rol: 'GESTOR'
        });
        usuarioId = usuario.id;
    });

    after(() => db?.close());

    let contador = 0;
    const crearProducto = (datos = {}) =>
        Producto.create({ referencia: `T-${Date.now()}-${contador++}`, nombre: 'Teclado', ...datos });

    const mover = (cantidad, tipo = 'AJUSTE', opciones) =>
        registrarMovimiento({ productoId: producto.id, cantidad, tipo, usuarioId }, opciones);

    // Comprueba el stock y que coincide con la suma de los movimientos
    const comprobarStock = async (esperado, numMovimientos) => {
        await producto.reload();
        const movimientos = await MovimientoStock.findAll({ where: { productoId: producto.id } });
        assert.equal(producto.stockActual, esperado);
        assert.equal(movimientos.reduce((suma, m) => suma + m.cantidad, 0), esperado);
        assert.equal(movimientos.length, numMovimientos);
    };

    beforeEach(async () => { producto = await crearProducto(); });

    test('suma y resta stock guardando un movimiento por cambio', async () => {
        await mover(10, 'COMPRA');
        await mover(-4, 'VENTA');
        await comprobarStock(6, 2);
    });

    test('permite dejar el stock a 0 pero no en negativo', async () => {
        await mover(3, 'COMPRA');
        await assert.rejects(mover(-4, 'VENTA'), { statusCode: 409 });
        await comprobarStock(3, 1);
        await mover(-3, 'VENTA');
        await comprobarStock(0, 2);
    });

    test('si falla la transacción de quien llama, se deshacen stock y movimiento', async () => {
        await assert.rejects(db.transaction(async (transaction) => {
            await mover(5, 'COMPRA', { transaction });
            throw new Error('fallo posterior');
        }), /fallo posterior/);
        await comprobarStock(0, 0);
    });

    test('si no se puede guardar el movimiento, el stock no cambia', async () => {
        await assert.rejects(registrarMovimiento({
            productoId: producto.id, cantidad: 5, tipo: 'COMPRA', usuarioId: 99999999
        }));
        await comprobarStock(0, 0);
    });

    test('dos ventas simultáneas de la última unidad: una pasa y otra falla', async () => {
        await mover(1, 'COMPRA');
        const resultados = await Promise.allSettled([mover(-1, 'VENTA'), mover(-1, 'VENTA')]);
        assert.deepEqual(resultados.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
        assert.equal(resultados.find((r) => r.status === 'rejected').reason.statusCode, 409);
        await comprobarStock(0, 2);
    });

    test('rechaza datos no válidos, servicios y productos inexistentes', async () => {
        for (const [cantidad, tipo] of [[0, 'AJUSTE'], [1.5, 'AJUSTE'], ['5', 'AJUSTE'], [5, 'OTRO'], [-5, 'COMPRA'], [5, 'VENTA']]) {
            await assert.rejects(mover(cantidad, tipo), { statusCode: 400 });
        }
        await assert.rejects(registrarMovimiento({ productoId: 99999999, cantidad: 1, tipo: 'AJUSTE', usuarioId }), { statusCode: 404 });
        await comprobarStock(0, 0);
        producto = await crearProducto({ esServicio: true });
        await assert.rejects(mover(1), { statusCode: 400 });
    });

    test('los movimientos no se pueden editar ni borrar', async () => {
        const movimiento = await mover(5, 'COMPRA');
        const where = { id: movimiento.id };
        await assert.rejects(movimiento.update({ cantidad: 50 }), /no se pueden editar ni borrar/);
        await assert.rejects(movimiento.destroy(), /no se pueden editar ni borrar/);
        await assert.rejects(MovimientoStock.update({ cantidad: 50 }, { where }), /no se pueden editar ni borrar/);
        await assert.rejects(MovimientoStock.destroy({ where }), /no se pueden editar ni borrar/);
        await comprobarStock(5, 1);
    });
});
