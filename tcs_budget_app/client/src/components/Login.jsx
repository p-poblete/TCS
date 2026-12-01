import { useState } from 'react';
import { login, register } from '../services/authService';

export default function Login({ onLogin, lang }) {
  const en = lang === 'en';
  const [mode, setMode] = useState('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const isRegister = mode === 'register';

  const submit = async (event) => {
    event.preventDefault();
    setError('');
    setNotice('');
    setBusy(true);
    try {
      if (isRegister) {
        await register(username.trim(), password);
        setNotice(en ? 'Account created. You can sign in now.' : 'Cuenta creada. Ya puedes iniciar sesión.');
        setMode('login');
        setPassword('');
      } else {
        onLogin(await login(username.trim(), password));
      }
    } catch (err) {
      setError(err.message === 'Failed to fetch'
        ? (en ? 'Could not reach the server' : 'No se pudo conectar con el servidor')
        : err.message);
    } finally {
      setBusy(false);
    }
  };

  const field = 'w-full min-h-11 px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500';

  return (
    <main className="w-full min-h-screen flex items-center justify-center px-4 bg-gray-50 dark:bg-gray-900 text-gray-800 dark:text-gray-100">
      <form onSubmit={submit} className="w-full max-w-sm rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-6 shadow-sm" noValidate>
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">
          {isRegister ? (en ? 'Create account' : 'Crear cuenta') : (en ? 'Sign in' : 'Iniciar sesión')}
        </h1>
        <p className="mt-1 mb-6 text-sm text-gray-500 dark:text-gray-400">
          {en ? 'Budget 50/30/20 — protected with JWT' : 'Presupuesto 50/30/20 — protegido con JWT'}
        </p>

        <label htmlFor="login-user" className="block text-sm font-medium mb-1">{en ? 'Username' : 'Usuario'}</label>
        <input id="login-user" name="username" autoComplete="username" required minLength={3} maxLength={30}
          value={username} onChange={e => setUsername(e.target.value)} className={`${field} mb-4`} />

        <label htmlFor="login-pass" className="block text-sm font-medium mb-1">{en ? 'Password' : 'Contraseña'}</label>
        <input id="login-pass" name="password" type="password" required minLength={isRegister ? 8 : 1} maxLength={72}
          autoComplete={isRegister ? 'new-password' : 'current-password'}
          value={password} onChange={e => setPassword(e.target.value)} className={field} />
        {isRegister && <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{en ? 'At least 8 characters.' : 'Mínimo 8 caracteres.'}</p>}

        <div aria-live="polite" className="min-h-6 mt-3 text-sm">
          {error && <p className="text-red-600 dark:text-red-400">{error}</p>}
          {notice && <p className="text-green-700 dark:text-green-400">{notice}</p>}
        </div>

        <button type="submit" disabled={busy || !username.trim() || !password}
          className="mt-2 w-full min-h-11 rounded-lg bg-blue-600 px-4 py-2 font-medium text-white hover:bg-blue-700 disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500">
          {busy ? (en ? 'Please wait…' : 'Espera…') : isRegister ? (en ? 'Create account' : 'Crear cuenta') : (en ? 'Sign in' : 'Entrar')}
        </button>

        <button type="button" onClick={() => { setMode(isRegister ? 'login' : 'register'); setError(''); setNotice(''); }}
          className="mt-3 w-full min-h-11 text-sm text-blue-700 dark:text-blue-300 hover:underline">
          {isRegister ? (en ? 'I already have an account' : 'Ya tengo cuenta') : (en ? 'Create an account' : 'Crear una cuenta')}
        </button>
      </form>
    </main>
  );
}
