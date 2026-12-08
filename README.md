# Mini Antojos — tienda en línea

Tienda de llaveros artesanales con carrito, pedidos, seguimiento por folio y panel de ventas.

## Qué incluye

- **Tienda** (`/`): catálogo con fotos, vista ampliada, carrito guardado en el navegador, descuento por volumen, pedidos especiales, proceso de compra (datos, entrega y pago), confirmación con folio y botón de WhatsApp, rastreo de pedidos. Se puede instalar como app (PWA).
- **Panel** (`/admin`): resumen de ventas, pedidos con estados (nuevo → confirmado → pagado → enviado → entregado, o cancelado), notas internas, ajuste de total para pedidos especiales, productos con fotos y existencias, y ajustes de la tienda.
- Las existencias bajan al recibir un pedido y se regresan si el pedido se cancela.

## Variables de entorno

| Variable | Para qué |
|---|---|
| `DATABASE_URL` | Conexión a PostgreSQL. Sin ella, los datos se guardan en `data.json` (solo para pruebas). |
| `ADMIN_PASSWORD` | Contraseña del panel `/admin`. |
| `SESSION_SECRET` | Texto aleatorio largo para firmar la sesión del panel. |
| `STORE_WHATSAPP` | Número de WhatsApp inicial con código de país (ej. `1555...` para Estados Unidos). Se puede cambiar en Ajustes. |
| `NODE_ENV` | `production` en el servidor. |

## Correr en tu computadora

```
npm install
npm start
```

Abre http://localhost:3000. El panel está en http://localhost:3000/admin (contraseña local: `admin`).
