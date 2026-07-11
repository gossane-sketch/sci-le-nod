import { useState, useEffect } from 'react'
import { supabase } from './lib/supabase'
import { PROFILES } from './lib/profiles'
import Dashboard from './pages/Dashboard'
import Calendrier from './pages/Calendrier'
import Comptes from './pages/Comptes'
import Communication from './pages/Communication'
import Reunion from './pages/Reunion'

const PAGES = [
  { id: 'dashboard', label: 'Accueil',     icon: '🏠' },
  { id: 'cal',       label: 'Calendrier',  icon: '📅' },
  { id: 'comptes',   label: 'Comptes',     icon: '💶' },
  { id: 'messages',  label: 'Messages',    icon: '💬' },
  { id: 'reunion',   label: 'Réunion',     icon: '📋' },
]

export default function App() {
  const [userId, setUserId] = useState(() => localStorage.getItem('nid_user') || null)
  const [page, setPage] = useState('dashboard')
  const [pinStep, setPinStep] = useState(null) // null | 'enter' | 'create' | 'confirm'
  const [selectedUser, setSelectedUser] = useState(null)
  const [pinInput, setPinInput] = useState('')
  const [pinConfirm, setPinConfirm] = useState('')
  const [pinError, setPinError] = useState('')

  const profile = PROFILES.find(p => p.id === userId)

  async function handleUserSelect(id) {
    setSelectedUser(id)
    setPinInput('')
    setPinConfirm('')
    setPinError('')
    const { data } = await supabase.from('user_pins').select('pin').eq('user_id', id).single()
    if (data) {
      setPinStep('enter')
    } else {
      setPinStep('create')
    }
  }

  async function handlePinSubmit() {
    if (pinStep === 'enter') {
      const { data } = await supabase.from('user_pins').select('pin').eq('user_id', selectedUser).single()
      if (data && data.pin === pinInput) {
        setUserId(selectedUser)
        localStorage.setItem('nid_user', selectedUser)
        setPinStep(null)
      } else {
        setPinError('Code incorrect')
        setPinInput('')
      }
    } else if (pinStep === 'create') {
      if (pinInput.length < 4) { setPinError('4 chiffres minimum'); return }
      setPinStep('confirm')
      setPinConfirm('')
      setPinError('')
    } else if (pinStep === 'confirm') {
      if (pinConfirm !== pinInput) { setPinError('Les codes ne correspondent pas'); setPinStep('create'); setPinInput(''); setPinConfirm(''); return }
      await supabase.from('user_pins').insert({ user_id: selectedUser, pin: pinInput })
      setUserId(selectedUser)
      localStorage.setItem('nid_user', selectedUser)
      setPinStep(null)
    }
  }

  function logout() {
    setUserId(null)
    localStorage.removeItem('nid_user')
    setPinStep(null)
    setSelectedUser(null)
    setPinInput('')
  }

  // Login screen
  if (!userId) {
    // PIN entry sub-screen
    if (pinStep && selectedUser) {
      const sp = PROFILES.find(p => p.id === selectedUser)
      const isConfirm = pinStep === 'confirm'
      const isCreate = pinStep === 'create'
      const value = isConfirm ? pinConfirm : pinInput
      const setter = isConfirm ? setPinConfirm : setPinInput

      return (
        <div className="min-h-screen flex flex-col items-center justify-center px-6 py-12"
             style={{ background: 'linear-gradient(160deg, #F5EDD8 0%, #FAF6F0 50%, #E8F5EE 100%)' }}>
          <div className="w-14 h-14 rounded-full flex items-center justify-center text-2xl mb-3"
            style={{ background: sp.bg }}>{sp.petIcon}</div>
          <h2 className="text-lg font-semibold text-gray-800 mb-1">{sp.name}</h2>
          <p className="text-sm text-gray-500 mb-5">
            {isCreate ? 'Choisissez un code à 4 chiffres' : isConfirm ? 'Confirmez votre code' : 'Entrez votre code'}
          </p>

          {/* PIN dots */}
          <div className="flex gap-3 mb-5">
            {[0,1,2,3].map(i => (
              <div key={i} className="w-4 h-4 rounded-full transition-all duration-150"
                style={{ background: value.length > i ? sp.color : '#D1C5B8' }} />
            ))}
          </div>

          {pinError && <p className="text-sm text-red-500 mb-3">{pinError}</p>}

          {/* Numpad */}
          <div className="grid grid-cols-3 gap-3 w-full max-w-[240px]">
            {[1,2,3,4,5,6,7,8,9,null,0,'⌫'].map((n, i) => (
              n === null ? <div key={i} /> :
              <button key={i}
                onClick={() => {
                  setPinError('')
                  if (n === '⌫') { setter(v => v.slice(0,-1)); return }
                  const next = value + n
                  if (next.length > 4) return
                  setter(next)
                  if (next.length === 4 && pinStep === 'enter') {
                    // Auto-submit on 4 digits for enter mode
                    setTimeout(() => {
                      if (pinStep === 'enter') {
                        supabase.from('user_pins').select('pin').eq('user_id', selectedUser).single()
                          .then(({ data }) => {
                            if (data && data.pin === next) {
                              setUserId(selectedUser)
                              localStorage.setItem('nid_user', selectedUser)
                              setPinStep(null)
                            } else {
                              setPinError('Code incorrect')
                              setPinInput('')
                            }
                          })
                      }
                    }, 200)
                  }
                }}
                className="h-14 rounded-2xl text-xl font-medium bg-white border border-stone-200 active:bg-stone-100 transition">
                {n}
              </button>
            ))}
          </div>

          {(isCreate || isConfirm) && value.length === 4 && (
            <button onClick={handlePinSubmit}
              className="mt-5 px-8 py-3 rounded-xl text-white font-medium active:scale-95 transition"
              style={{ background: sp.color }}>
              {isConfirm ? 'Confirmer' : 'Suivant'}
            </button>
          )}

          <button onClick={() => { setPinStep(null); setSelectedUser(null) }}
            className="mt-4 text-sm text-gray-400">← Retour</button>
        </div>
      )
    }

    // User select screen
    return (
      <div className="min-h-screen flex flex-col items-center justify-center px-6 py-12"
           style={{ background: 'linear-gradient(160deg, #F5EDD8 0%, #FAF6F0 50%, #E8F5EE 100%)' }}>
        <div className="text-5xl mb-3">🪺</div>
        <h1 className="text-2xl font-semibold text-nid-warm mb-1">SCI Le Nid</h1>
        <p className="text-sm text-gray-500 mb-8">Qui êtes-vous aujourd'hui ?</p>
        <div className="grid grid-cols-2 gap-4 w-full max-w-sm">
          {PROFILES.map(p => (
            <button key={p.id} onClick={() => handleUserSelect(p.id)}
              className="rounded-2xl p-5 text-center border-2 transition-all active:scale-95"
              style={{ background: p.bg, borderColor: p.color + '40' }}>
              <div className="text-3xl mb-2">{p.petIcon}</div>
              <div className="font-semibold text-gray-800">{p.name}</div>
              <div className="text-xs mt-1" style={{ color: p.color }}>{p.pets}</div>
            </button>
          ))}
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen flex flex-col" style={{ background: '#FAF6F0', maxWidth: 520, margin: '0 auto' }}>
      {/* Topbar */}
      <div className="flex items-center justify-between px-4 py-3 bg-white border-b border-stone-100 sticky top-0 z-10">
        <div className="flex items-center gap-2">
          <span className="text-xl">🪺</span>
          <span className="font-semibold text-nid-warm">SCI Le Nid</span>
        </div>
        <button onClick={logout}
          className="flex items-center gap-2 text-sm px-3 py-1.5 rounded-full border transition"
          style={{ borderColor: profile.color + '60', color: profile.color, background: profile.bg }}>
          <span>{profile.petIcon}</span>
          <span>{profile.name}</span>
        </button>
      </div>

      {/* Page content */}
      <div className="flex-1 overflow-y-auto pb-24">
        {page === 'dashboard' && <Dashboard userId={userId} onNavigate={setPage} />}
        {page === 'cal'       && <Calendrier userId={userId} />}
        {page === 'comptes'   && <Comptes userId={userId} />}
        {page === 'messages'  && <Communication userId={userId} />}
        {page === 'reunion'   && <Reunion userId={userId} />}
      </div>

      {/* Bottom nav */}
      <div className="fixed bottom-0 left-0 right-0 bg-white border-t border-stone-100 flex z-10"
           style={{ maxWidth: 520, margin: '0 auto', left: '50%', transform: 'translateX(-50%)', width: '100%' }}>
        {PAGES.map(p => (
          <button key={p.id} onClick={() => setPage(p.id)}
            className="flex-1 flex flex-col items-center gap-0.5 py-2 pb-3 transition-colors"
            style={{ color: page === p.id ? '#8B5E3C' : '#9CA3AF' }}>
            <span className="text-lg leading-none">{p.icon}</span>
            <span className={`text-[10px] ${page === p.id ? 'font-semibold' : ''}`}>{p.label}</span>
          </button>
        ))}
      </div>
    </div>
  )
}
