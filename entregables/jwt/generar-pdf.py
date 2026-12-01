#!/usr/bin/env python3
"""Genera TCS-autenticacion-jwt.pdf con la evidencia del avance de autenticación JWT.

Capturas: Playwright sobre http://localhost:5173. curl-evidencia.txt y pruebas.txt: salidas reales.
"""
import html
import os
import subprocess
from pathlib import Path

base = Path(__file__).resolve().parent
chrome = os.environ.get("CHROME_PATH") or str(sorted((Path.home() / ".cache/ms-playwright").glob(
    "chromium_headless_shell-*/chrome-headless-shell-linux64/chrome-headless-shell"))[-1])

leer = lambda nombre: html.escape((base / nombre).read_text(encoding="utf-8"))
figura = lambda archivo, pie: f'<figure><img src="{archivo}"><figcaption>{pie}</figcaption></figure>'

cuerpo = f"""
<h1>Proyecto final — Autenticación con JWT</h1>
<p class="sub">Tópicos en Ciencia de la Computación · Avance · App de presupuestos 50/30/20 (Express + SQLite + React)</p>

<h2>Qué se implementó</h2>
<ul>
<li><b>Servicio de login</b> <code>POST /api/auth/login</code>: valida usuario y contraseña (hash bcrypt) y devuelve un JWT HS256 con caducidad de 1 h.</li>
<li><b>Registro</b> <code>POST /api/auth/register</code> y <code>GET /api/auth/me</code> para consultar el usuario del token.</li>
<li><b>Bearer token</b>: el middleware <code>authenticate</code> exige <code>Authorization: Bearer &lt;token&gt;</code> en
<code>/api/budget</code> y <code>/api/transactions</code> (crear, editar, borrar, importar); verifica firma, algoritmo, emisor y caducidad.</li>
<li><b>Cliente React</b>: pantalla de login, token en <code>localStorage</code>, cabecera Bearer en cada petición, cierre de sesión y vuelta al login ante un 401.</li>
</ul>
<p>Capas: <code>db.js</code> (tabla users) → <code>userRepository</code> → <code>authService</code> → <code>authController</code> + middleware <code>authenticate</code>.</p>

<h2>Servicio de login y bearer token (curl, ejecución real)</h2>
<pre>{leer("curl-evidencia.txt")}</pre>

<h2>Pruebas automatizadas (<code>node --test tests/auth.test.cjs</code>)</h2>
<pre>{leer("pruebas.txt")}</pre>

<h2>Interfaz en funcionamiento</h2>
{figura("01-login-error.png", "1. Login con contraseña incorrecta: la API responde 401 y se muestra el error.")}
{figura("02-tablero-sesion.png", "2. Login correcto: el tablero carga /api/budget enviando el bearer token.")}
{figura("03-menu-cerrar-sesion.png", "3. Menú Opciones con el usuario autenticado y «Cerrar sesión».")}

<h2>Siguiente avance</h2>
<p>Asociar los movimientos a cada usuario, autenticar Socket.io y renovar sesiones.</p>
"""

css = """
@page{size:A4;margin:14mm}
body{font:10.5pt system-ui,sans-serif;color:#111}
h1{font-size:17pt;margin:0}
.sub{color:#555;margin:2px 0 10px}
h2{font-size:12.5pt;margin:14px 0 6px;break-after:avoid}
ul{padding-left:18px;margin:4px 0}
li{margin:2px 0}
code{font-size:9pt;background:#f1f3f5;padding:0 3px;border-radius:3px}
pre{font-size:7.6pt;background:#f6f8fa;border:1px solid #ddd;padding:8px;white-space:pre-wrap;word-break:break-all;break-inside:avoid}
figure{margin:0 0 12px;break-inside:avoid}
img{max-width:100%;max-height:115mm;display:block;margin:auto;border:1px solid #ccc}
figcaption{font-size:9.5pt;text-align:center;margin-top:4px}
"""

tmp = base / "informe.html"
tmp.write_text(f"<!doctype html><meta charset=utf-8><style>{css}</style>{cuerpo}", encoding="utf-8")
salida = base / "TCS-autenticacion-jwt.pdf"
subprocess.run([chrome, "--headless", "--no-sandbox", "--no-pdf-header-footer",
                f"--print-to-pdf={salida}", tmp.as_uri()], check=True, capture_output=True)
tmp.unlink()
print(salida)
