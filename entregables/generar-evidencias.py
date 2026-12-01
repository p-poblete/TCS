#!/usr/bin/env python3
"""Regenera evidencias en este equipo; requiere Node 22, helper CDP de diseño y Pillow."""
from pathlib import Path
import os, subprocess
from PIL import Image
base=Path(__file__).resolve().parent
project=base.parent
env=os.environ.copy()
if not env.get('CHROME_PATH'):
    candidates=list((Path.home()/'.cache/ms-playwright').glob('chromium_headless_shell-*/chrome-headless-shell-linux64/chrome-headless-shell'))
    if candidates: env['CHROME_PATH']=str(sorted(candidates)[-1])
if not env.get('TCS_EVIDENCE_URL'):
    raise SystemExit('Define TCS_EVIDENCE_URL con el cliente conectado a una base SQLite temporal vacía.')
subprocess.run(['node',str(base/'capturar.mjs')],cwd=project,env=env,check=True,timeout=120)
images=[Image.open(base/'capturas'/f'{name}.png').convert('RGB') for name in ['escritorio','tablet','movil','presupuesto-importado']]
images[0].save(base/'TCS-interfaz-en-funcionamiento.pdf',save_all=True,append_images=images[1:],resolution=120)
print(base/'TCS-interfaz-en-funcionamiento.pdf')
