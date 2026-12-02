# SistemV · Backend (FastAPI + PostgreSQL 16 + PostGIS)

API REST `/api/v1` diseñada conforme a [`docs/DOCUMENTACION.md`](../docs/DOCUMENTACION.md).

## Levantar con Docker (BD + API)

Desde la raíz del repositorio:

```bash
docker compose up --build -d
```

Esto inicializa dos bases aisladas (`vot_campana` y `vot_gobierno`) con los esquemas en `db/schema/` y datos ficticios de desarrollo (`db/seed_dev.sql`):
- Usuarios demo (contraseña `Demo1234!`): `admin@ejemplo.mx`, `coord.centro@ejemplo.mx`, `cap01@ejemplo.mx`.
- API disponible en `http://localhost:8000` (documentación Swagger en `http://localhost:8000/docs`).

## Desarrollo local sin Docker para la API

```bash
cd backend
.venv\Scripts\uvicorn app.main:app --reload --port 8000
```

## Pruebas

```bash
cd backend
.venv\Scripts\pytest
```
