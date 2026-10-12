import { useState, useEffect } from 'react';
import es from '../locales/es.json';
import en from '../locales/en.json';

const dictionaries = { es, en };

export const useLanguage = () => {
  const [lang, setLang] = useState(() => {
    return localStorage.getItem('app-lang') || 'es';
  });

  useEffect(() => {
    localStorage.setItem('app-lang', lang);
  }, [lang]);

  // Función Stateful para alternar el idioma
  const toggleLanguage = () => {
    setLang((prev) => (prev === 'es' ? 'en' : 'es'));
  };

  /**
   * Obtiene la traducción dada una clave anidada (ej. "header.title")
   * y permite reemplazar variables (ej. { count: 5, total: 10 })
   */
  const t = (key, params = {}) => {
    const dictionary = dictionaries[lang] || dictionaries.es;
    const keys = key.split('.');
    
    // Navega en el objeto JSON anidado
    let translation = keys.reduce((acc, currentKey) => {
      return acc && acc[currentKey] ? acc[currentKey] : null;
    }, dictionary);

    if (!translation) return key; // Retorna la clave si no encuentra la traducción

    // Reemplaza variables del tipo {{variable}}
    Object.keys(params).forEach((paramKey) => {
      translation = translation.replace(`{{${paramKey}}}`, params[paramKey]);
    });

    return translation;
  };

  return { lang, setLang, toggleLanguage, t };
};
