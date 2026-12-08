"""Límite de intentos de inicio de sesión (en memoria, por proceso).

Cuenta los fallos por (correo, IP). Al llegar al máximo dentro de la ventana, bloquea ese par
durante `bloqueo` segundos. Un inicio de sesión correcto reinicia el contador.

Limitación conocida: vive en la memoria del proceso. Con varios procesos o servidores el conteo
no se comparte; para eso habría que moverlo a la base de datos o a Redis.
"""
from __future__ import annotations

import time
from collections import deque
from collections.abc import Callable


class LoginLimiter:
    def __init__(
        self,
        max_fallos: int = 5,
        ventana_s: int = 900,
        bloqueo_s: int = 900,
        reloj: Callable[[], float] = time.monotonic,
        max_claves: int = 20000,
    ) -> None:
        self._max = max_fallos
        self._ventana = ventana_s
        self._bloqueo = bloqueo_s
        self._reloj = reloj
        self._max_claves = max_claves
        self._fallos: dict[str, deque[float]] = {}
        self._bloqueado_hasta: dict[str, float] = {}

    @staticmethod
    def clave(correo: str, ip: str) -> str:
        return f"{correo.strip().lower()}|{ip}"

    def _limpiar(self, ahora: float) -> None:
        if len(self._fallos) + len(self._bloqueado_hasta) < self._max_claves:
            return
        for k in [k for k, t in self._bloqueado_hasta.items() if t <= ahora]:
            del self._bloqueado_hasta[k]
        for k in [k for k, d in self._fallos.items() if not d or d[-1] < ahora - self._ventana]:
            del self._fallos[k]

    def segundos_bloqueo(self, clave: str) -> int:
        """Segundos que faltan para poder reintentar (0 si no está bloqueado)."""
        ahora = self._reloj()
        hasta = self._bloqueado_hasta.get(clave)
        if hasta is None:
            return 0
        if hasta <= ahora:
            del self._bloqueado_hasta[clave]
            self._fallos.pop(clave, None)
            return 0
        return int(hasta - ahora) + 1

    def registrar_fallo(self, clave: str) -> None:
        ahora = self._reloj()
        self._limpiar(ahora)
        d = self._fallos.setdefault(clave, deque())
        d.append(ahora)
        while d and d[0] < ahora - self._ventana:
            d.popleft()
        if len(d) >= self._max:
            self._bloqueado_hasta[clave] = ahora + self._bloqueo

    def registrar_exito(self, clave: str) -> None:
        self._fallos.pop(clave, None)
        self._bloqueado_hasta.pop(clave, None)
