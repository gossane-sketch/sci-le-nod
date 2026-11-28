import { useState, useEffect } from 'react'
import { supabase } from '../lib/supabase'
import { getProfile, PROFILES } from '../lib/profiles'
import { format, getDate, parseISO, getDaysInMonth } from 'date-fns'
import { fr } from 'date-fns/locale'

export default function Dashboard({ userId, onNavigate }) {
  const [depenses, setDepenses] = useState([])
  const [echeances, setEcheances] = useState([])
  const [messages, setMessages] = useState([])
  const [versements, setVersements] = useState([])
  const [soldeInitial, setSoldeInitial] = useState(0)
  const [loading, setLoading] = useState(true)

  // Synchronise les échéances actives → crée automatiquement les dépenses mensuelles
  async function syncEcheancesToDepenses() {
    try {
      const now = new Date()
      const todayDay = getDate(now)
      const currentMonth = format(now, 'yyyy-MM')
      const prevDate = new Date(now.getFullYear(), now.getMonth() - 1, 1)
      const prevMonth = format(prevDate, 'yyyy-MM')
      const prevMonthDays = getDaysInMonth(prevDate)

      const { data: activeEch } = await supabase.from('echeances').select('*').eq('actif', true)
      if (!activeEch || activeEch.length === 0) return

      const { data: existingAuto } = await supabase.from('depenses').select('echeance_id, mois_echeance')
        .not('echeance_id', 'is', null)
        .in('mois_echeance', [currentMonth, prevMonth])

      const existing = new Set((existingAuto || []).map(d => `${d.echeance_id}_${d.mois_echeance}`))
      const toInsert = []

      for (const ech of activeEch) {
        if (ech.jour_du_mois <= todayDay && !existing.has(`${ech.id}_${currentMonth}`)) {
          toInsert.push({
            label: `${ech.label} (auto)`,
            montant: parseFloat(ech.montant),
            par: 'system', date: format(new Date(now.getFullYear(), now.getMonth(), Math.min(ech.jour_du_mois, getDaysInMonth(now))), 'yyyy-MM-dd'),
            pinned: false, type: 'depense',
            echeance_id: ech.id, mois_echeance: currentMonth
          })
        }
        if (!existing.has(`${ech.id}_${prevMonth}`)) {
          toInsert.push({
            label: `${ech.label} (auto)`,
            montant: parseFloat(ech.montant),
            par: 'system', date: format(new Date(prevDate.getFullYear(), prevDate.getMonth(), Math.min(ech.jour_du_mois, prevMonthDays)), 'yyyy-MM-dd'),
            pinned: false, type: 'depense',
            echeance_id: ech.id, mois_echeance: prevMonth
          })
        }
      }

      if (toInsert.length > 0) {
        await supabase.from('depenses').insert(toInsert)
      }
    } catch (err) {
      console.error('syncEcheances exception:', err)
    }
  }

  useEffect(() => {
    syncEcheancesToDepenses().then(() => fetchAll())
    const ch1 = supabase.channel('dash-dep').on('postgres_changes', { event: '*', schema: 'public', table: 'depenses' }, fetchAll).subscribe()
    const ch2 = supabase.channel('dash-ech').on('postgres_changes', { event: '*', schema: 'public', table: 'echeances' }, fetchAll).subscribe()
    const ch3 = supabase.channel('dash-msg').on('postgres_changes', { event: '*', schema: 'public', table: 'messages' }, fetchAll).subscribe()
    const ch4 = supabase.channel('dash-cfg').on('postgres_changes', { event: '*', schema: 'public', table: 'compte_config' }, fetchAll).subscribe()
    const ch5 = supabase.channel('dash-vers').on('postgres_changes', { event: '*', schema: 'public', table: 'versements' }, fetchAll).subscribe()
    return () => { supabase.removeChannel(ch1); supabase.removeChannel(ch2); supabase.removeChannel(ch3); supabase.removeChannel(ch4); supabase.removeChannel(ch5) }
  }, [])

  async function fetchAll() {
    const [r1, r2, r3, r4, r5] = await Promise.all([
      supabase.from('depenses').select('*').order('created_at', { ascending: false }),
      supabase.from('echeances').select('*').order('jour_du_mois'),
      supabase.from('messages').select('*').eq('pinned', true).order('pin_started_at', { ascending: false }),
      supabase.from('compte_config').select('*').eq('id', 'main').maybeSingle(),
      supabase.from('versements').select('*'),
    ])
    if (r1.data) setDepenses(r1.data)
    if (r2.data) setEcheances(r2.data)
    if (r3.data) setMessages(r3.data)
    if (r4.data) setSoldeInitial(parseFloat(r4.data.solde_initial) || 0)
    if (r5.data) setVersements(r5.data)
    setLoading(false)
  }

  const now = new Date()
  const todayDay = getDate(now)

  // Account balance: solde initial + versements + revenus - dépenses
  const totalRevenus = depenses.filter(d => d.type === 'revenu').reduce((s, d) => s + parseFloat(d.montant || 0), 0)
  const totalDepenses = depenses.filter(d => d.type === 'depense' || !d.type).reduce((s, d) => s + parseFloat(d.montant || 0), 0)
  const totalVersements = versements.reduce((s, v) => s + parseFloat(v.montant || 0), 0)
  const solde = soldeInitial + totalVersements + totalRevenus - totalDepenses
  const pinnedDeps = depenses.filter(d => d.pinned)

  // Next échéance
  const activeEch = echeances.filter(e => e.actif)
  const sortedEch = [...activeEch].sort((a, b) => {
    let da = a.jour_du_mois - todayDay; if (da <= 0) da += 31
    let db = b.jour_du_mois - todayDay; if (db <= 0) db += 31
    return da - db
  })
  const nextEch = sortedEch[0]
  const nextEchDiff = nextEch ? (() => {
    let d = nextEch.jour_du_mois - todayDay
    if (d <= 0) { const dim = new Date(now.getFullYear(), now.getMonth()+1, 0).getDate(); d += dim }
    return d
  })() : null

  // Pinned échéances on dashboard (not expired)
  const pinnedEcheances = echeances.filter(e => {
    if (!e.pinned_dashboard) return false
    if (e.pin_started_at && e.pin_duration_hours) {
      const expires = new Date(e.pin_started_at).getTime() + e.pin_duration_hours * 3600000
      if (Date.now() > expires) return false
    }
    return true
  })

  // Pinned messages (not expired)
  const pinnedMessages = messages.filter(m => {
    if (!m.pinned) return false
    if (m.pin_started_at && m.pin_duration_hours) {
      const expires = new Date(m.pin_started_at).getTime() + m.pin_duration_hours * 3600000
      if (Date.now() > expires) return false
    }
    return true
  })

  if (loading) return <div className="p-6 text-center text-gray-400">Chargement…</div>

  const profile = getProfile(userId)

  return (
    <div className="p-4 page-enter">
      {/* Welcome */}
      <div className="mb-5">
        <h1 className="text-xl font-semibold text-gray-800">
          Bonjour {profile.name} {profile.petIcon}
        </h1>
        <p className="text-sm text-gray-400 mt-0.5">
          {format(now, "EEEE d MMMM yyyy", { locale: fr })}
        </p>
      </div>

      {/* État du compte */}
      <div className="bg-white rounded-2xl border border-stone-100 p-4 mb-3">
        <div className="flex items-center justify-between mb-3">
          <div className="text-xs font-semibold text-gray-400 uppercase tracking-wide">État du compte</div>
          <button onClick={() => onNavigate('comptes')}
            className="text-xs text-nid-warm font-medium">Voir détails →</button>
        </div>
        <div className={`text-3xl font-semibold ${solde >= 0 ? 'text-emerald-600' : 'text-red-500'}`}>
          {solde >= 0 ? '+' : ''}{solde.toFixed(2)} €
        </div>
        <div className="flex gap-3 text-xs text-gray-400 mt-1 flex-wrap">
          <span className="text-blue-500">⬡ Versements {totalVersements.toFixed(2)} €</span>
          <span className="text-emerald-500">▲ Revenus {totalRevenus.toFixed(2)} €</span>
          <span className="text-red-400">▼ Dépenses {totalDepenses.toFixed(2)} €</span>
        </div>
      </div>

      {/* Prochaine échéance */}
      {nextEch && (
        <div className="rounded-2xl p-4 mb-3 border"
          style={{
            background: nextEchDiff <= 3 ? '#FEF3E2' : '#E8F5EE',
            borderColor: nextEchDiff <= 3 ? '#F59E0B40' : '#BBE8CC'
          }}>
          <div className="flex items-center justify-between">
            <div>
              <div className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-1">Prochaine échéance</div>
              <div className="text-base font-semibold text-gray-800">{nextEch.label}</div>
              <div className="text-sm text-gray-500 mt-0.5">Le {nextEch.jour_du_mois} · {parseFloat(nextEch.montant).toFixed(2)} €</div>
            </div>
            <div className="text-right">
              <div className="text-2xl font-bold" style={{ color: nextEchDiff <= 3 ? '#D97706' : '#4A7C59' }}>
                {nextEchDiff === 0 ? "Aujourd'hui" : `J-${nextEchDiff}`}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Échéances épinglées */}
      {pinnedEcheances.length > 0 && (
        <div className="bg-white rounded-2xl border border-amber-200 p-4 mb-3">
          <div className="text-xs font-semibold text-amber-600 uppercase tracking-wide mb-3 flex items-center gap-1.5">
            <span>📌</span> Échéances importantes
          </div>
          {pinnedEcheances.map(e => {
            let diff = e.jour_du_mois - todayDay
            if (diff <= 0) { const dim = new Date(now.getFullYear(), now.getMonth()+1, 0).getDate(); diff += dim }
            return (
              <div key={e.id} className="flex justify-between items-center py-2 border-t border-stone-50">
                <span className="text-sm text-gray-700">{e.label}</span>
                <div className="flex items-center gap-2">
                  <span className="text-xs text-amber-600">J-{diff}</span>
                  <span className="text-sm font-semibold text-gray-800">{parseFloat(e.montant).toFixed(2)} €</span>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* Messages épinglés */}
      {pinnedMessages.length > 0 && (
        <div className="bg-white rounded-2xl border border-blue-200 p-4 mb-3">
          <div className="text-xs font-semibold text-blue-600 uppercase tracking-wide mb-3 flex items-center gap-1.5">
            <span>📌</span> Messages épinglés
          </div>
          {pinnedMessages.map(m => {
            const mp = getProfile(m.user_id)
            return (
              <div key={m.id} className="py-2.5 border-t border-stone-50">
                <div className="flex items-center gap-2 mb-1">
                  <span className="text-xs px-2 py-0.5 rounded-full" style={{ background: mp.bg, color: mp.color }}>
                    {mp.petIcon} {mp.name}
                  </span>
                  <span className="text-xs text-gray-400">
                    {m.created_at ? format(new Date(m.created_at), 'd MMM HH:mm', { locale: fr }) : ''}
                  </span>
                </div>
                <p className="text-sm text-gray-700">{m.texte}</p>
              </div>
            )
          })}
        </div>
      )}

      {/* Dépenses épinglées */}
      {pinnedDeps.length > 0 && (
        <div className="bg-white rounded-2xl border border-stone-100 p-4 mb-3">
          <div className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-3 flex items-center gap-1.5">
            <span>📌</span> Dépenses épinglées
          </div>
          {pinnedDeps.map(dep => {
            const dp = getProfile(dep.par)
            return (
              <div key={dep.id} className="flex justify-between items-center py-2 border-t border-stone-50">
                <div className="flex items-center gap-2">
                  <span className="text-xs" style={{ color: dp.color }}>{dp.petIcon}</span>
                  <span className="text-sm text-gray-700">{dep.label}</span>
                </div>
                <span className="text-sm font-semibold text-nid-warm">{parseFloat(dep.montant).toFixed(2)} €</span>
              </div>
            )
          })}
        </div>
      )}

      {/* Quick actions */}
      <div className="grid grid-cols-2 gap-3 mt-2">
        <button onClick={() => onNavigate('messages')}
          className="bg-white rounded-2xl border border-stone-100 p-4 text-center active:scale-95 transition">
          <div className="text-2xl mb-1">💬</div>
          <div className="text-sm text-gray-600">Messages</div>
        </button>
        <button onClick={() => onNavigate('reunion')}
          className="bg-white rounded-2xl border border-stone-100 p-4 text-center active:scale-95 transition">
          <div className="text-2xl mb-1">📋</div>
          <div className="text-sm text-gray-600">Réunion</div>
        </button>
      </div>
    </div>
  )
}
