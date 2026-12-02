// One place for the backend origin. Override with VITE_API_BASE (never put secrets in VITE_ vars).
export const API_BASE: string = import.meta.env.VITE_API_BASE ?? 'http://127.0.0.1:8000'
