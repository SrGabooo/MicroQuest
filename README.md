# 🗺️ MicroQuest — Explora tu ciudad como un videojuego

🔗 **Demo:** https://microquest-xi.vercel.app

Convierte la ciudad en un videojuego: descubre lugares, completa misiones geolocalizadas y gana puntos para subir en la clasificación.

## Problema
Muchas personas desconocen lugares interesantes de su propia ciudad y no existen suficientes experiencias interactivas para descubrirlos.

## Solución
MicroQuest permite crear misiones geolocalizadas que otros usuarios pueden completar: visitar un parque, encontrar un monumento, descubrir un lugar histórico, completar una ruta turística o visitar un punto recomendado por otro usuario.

## MVP
| # | Funcionalidad | Dónde |
|---|---|---|
| 1 | Mapa con misiones | `features/map` (Leaflet + OpenStreetMap) |
| 2 | Crear misión colocando un marcador | Botón **+ Crear misión** → toca el mapa → formulario |
| 3 | Consultar misiones disponibles | `features/missions` (filtros, búsqueda, orden por cercanía) |
| 4 | Marcar misión como completada | Popup del mapa o tarjeta de misión, **solo estando a menos de 100 m** (validado en Supabase) |
| 5 | Sumar puntos al participante | Vista `leaderboard` en PostgreSQL |
| 6 | Clasificación | `features/ranking` (podio + lista, en tiempo real) |

## Arquitectura
```
Angular (standalone + signals, zoneless)
├── core/        SupabaseService · ParticipantService · QuestStore (Realtime) · LocationService
├── shared/      Diálogo de nombre · Toasts
└── features/
    ├── map/       Mapa Leaflet + creación de misiones
    ├── missions/  Listado de misiones
    └── ranking/   Clasificación
Supabase: PostgreSQL (RLS) · Realtime
Leaflet + OpenStreetMap: ubicación y exploración
Vercel: hosting
```

## Base de datos (Supabase)
Migraciones en [`supabase/migrations`](supabase/migrations):
- `missions` y `mission_completions` (esquema del enunciado, más `category` y `created_by`).
- `participants`: identidad ligera (uuid guardado en el navegador + nombre visible).
- Vista `leaderboard`: puntos totales y misiones completadas por participante.
- RLS activado: lectura e inserción públicas (prototipo), sin edición ni borrado de misiones.
- Función `complete_mission()`: única vía para completar una misión. Calcula en el servidor la distancia (Haversine) entre el jugador y la misión y rechaza si supera 100 m (+ hasta 50 m de tolerancia por precisión del GPS). La inserción directa en `mission_completions` está bloqueada.
- Realtime habilitado en las tres tablas.

## Desarrollo local
```bash
npm install
npm start          # http://localhost:4200
npm run build      # dist/microquest/browser
```
La URL y la *anon key* de Supabase están en `src/environments/environment.ts` (la anon key es pública por diseño; los permisos los controla RLS).

## Deploy
Desplegado en Vercel (`vercel.json` incluye el rewrite SPA). El proyecto está conectado a este repositorio: cada push a `main` se despliega automáticamente en producción.
