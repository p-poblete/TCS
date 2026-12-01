// Países por región: dos llamadas asíncronas encadenadas por la interfaz.
// 1) Región → GET /region/{region} → lista de países.
// 2) País   → GET /alpha/{código}  → idiomas y nombre nativo.
// www.apicountries.com redirige a countries.dev sin cabeceras CORS en la
// redirección, por eso se llama directamente al destino final.
const API_URL = 'https://countries.dev';

// La API alternativa no ofrece un listado de regiones: lista estática.
const REGIONS = [
  ['africa', 'África'],
  ['americas', 'América'],
  ['asia', 'Asia'],
  ['europe', 'Europa'],
  ['oceania', 'Oceanía'],
  ['polar', 'Polar'],
  ['antarctic', 'Antártida'],
];

const $ = id => document.getElementById(id);
const regionSelect = $('region');
const countrySelect = $('country');
const status = $('status');
const tbody = $('languages');
const summary = $('summary');

// Un controlador por tipo de petición: si el usuario cambia de opción antes
// de recibir la respuesta, se cancela la anterior y no pisa a la nueva.
let regionRequest = null;
let countryRequest = null;

async function getJSON(path, signal) {
  const response = await fetch(`${API_URL}${path}`, { signal });
  if (!response.ok) throw new Error(`La API respondió HTTP ${response.status}`);
  return response.json();
}

function setStatus(text, isError = false) {
  status.textContent = text;
  status.classList.toggle('error', isError);
}

function option(value, text) {
  const element = document.createElement('option');
  element.value = value;
  element.textContent = text;
  return element;
}

function messageRow(text) {
  const row = tbody.insertRow();
  const cell = row.insertCell();
  cell.colSpan = 3;
  cell.textContent = text;
}

function resetTable(text) {
  summary.hidden = true;
  $('flag').removeAttribute('src');
  tbody.replaceChildren();
  messageRow(text);
}

async function loadCountries(region) {
  regionRequest?.abort();
  countryRequest?.abort();
  countrySelect.replaceChildren(option('', region ? 'Cargando países…' : 'Primero elige una región'));
  countrySelect.disabled = true;
  resetTable('Selecciona un país para ver la tabla.');
  if (!region) {
    setStatus('Elige una región para cargar sus países.');
    return;
  }

  regionRequest = new AbortController();
  setStatus('Cargando países…');
  try {
    const countries = await getJSON(`/region/${region}`, regionRequest.signal);
    countries.sort((a, b) => a.name.localeCompare(b.name, 'es'));
    countrySelect.replaceChildren(
      option('', 'Selecciona un país'),
      ...countries.map(country => option(country.alpha3Code, country.name)),
    );
    countrySelect.disabled = false;
    setStatus(`${countries.length} países cargados.`);
  } catch (error) {
    if (error.name === 'AbortError') return;
    countrySelect.replaceChildren(option('', 'No disponible'));
    setStatus(`No se pudieron cargar los países: ${error.message}`, true);
  }
}

async function loadCountry(code) {
  countryRequest?.abort();
  if (!code) {
    resetTable('Selecciona un país para ver la tabla.');
    setStatus('Selecciona un país.');
    return;
  }

  countryRequest = new AbortController();
  resetTable('Cargando…');
  setStatus('Cargando datos del país…');
  try {
    const country = await getJSON(`/alpha/${code}`, countryRequest.signal);
    showCountry(country);
    setStatus(`Datos de ${country.name} cargados.`);
  } catch (error) {
    if (error.name === 'AbortError') return;
    resetTable('Sin datos.');
    setStatus(`No se pudo cargar el país: ${error.message}`, true);
  }
}

function showCountry(country) {
  $('country-name').textContent = country.name;
  $('native-name').textContent = country.nativeName || '—';
  $('flag').src = country.flags?.svg || country.flags?.png || '';
  $('flag').alt = `Bandera de ${country.name}`;
  summary.hidden = false;

  tbody.replaceChildren();
  const languages = country.languages || [];
  if (!languages.length) {
    messageRow('La API no registra idiomas para este país.');
    return;
  }
  for (const language of languages) {
    const row = tbody.insertRow();
    row.insertCell().textContent = language.name;
    row.insertCell().textContent = language.nativeName || '—';
    row.insertCell().textContent = language.iso639_1 || '—';
  }
}

regionSelect.append(...REGIONS.map(([value, label]) => option(value, label)));
regionSelect.addEventListener('change', () => loadCountries(regionSelect.value));
countrySelect.addEventListener('change', () => loadCountry(countrySelect.value));
