import { useState, useEffect } from 'react'
import { supabase } from '../lib/supabase'
import { getProfile, PROFILES, MONTHS_FR } from '../lib/profiles'
import { format, parseISO, getDate, getDaysInMonth } from 'date-fns'
import { fr } from 'date-fns/locale'

const PIN_DURATIONS = [
  { label: '1 jour', hours: 24 },
  { label: '3 jours', hours: 72 },
  { label: '7 jours', hours: 168 },
  { label: '30 jours', hours: 720 },
]

export default function Comptes({ userId }) {
  const [mouvements, setMouvements] = useState([])
  const [echeances, setEcheances] = useState([])
  const [versements, setVersements] = useState([])
  const [versementConfigs, setVersementConfigs] = useState([])
  const [soldeInitial, setSoldeInitial] = useState(0)
  const [editSolde, setEditSolde] = useState(false)
  const [soldeInput, setSoldeInput] = useState('')
  const [tab, setTab] = useState('mouvements')
  const [subTab, setSubTab] = useState('tous')
  const [labelInput, setLabelInput] = useState('')
  const [montantInput, setMontantInput] = useState('')
  const [typeInput, setTypeInput] = useState('depense')
  const [newEch, setNewEch] = useState({ label: '', montant: '', jour: '' })
  const [loading, setLoading] = useState(true)
  const [pinPicker, setPinPicker] = useState(null)
  const [versMois, setVersMois] = useState(format(new Date(), 'yyyy-MM'))
  const [editingConfig, setEditingConfig] = useState(null) // user_id being edited
  const [configInput, setConfigInput] = useState('')
  const [versementForm, setVersementForm] = useState(null) // { user_id, montant, date }

  useEffect(() => {
    syncEcheancesToDepenses().then(() => fetchAll())
    const ch1 = supabase.channel('dep5').on('postgres_changes', { event: '*', schema: 'public', table: 'depenses' }, fetchAll).subscribe()
    const ch2 = supabase.channel('ech5').on('postgres_changes', { event: '*', schema: 'public', table: 'echeances' }, fetchAll).subscribe()
    const ch3 = supabase.channel('cfg5').on('postgres_changes', { event: '*', schema: 'public', table: 'compte_config' }, fetchAll).subscribe()
    const ch4 = supabase.channel('vers5').on('postgres_changes', { event: '*', schema: 'public', table: 'versements' }, fetchAll).subscribe()
    const ch5 = supabase.channel('vcfg5').on('postgres_changes', { event: '*', schema: 'public', table: 'versement_config' }, fetchAll).subscribe()
    return () => { supabase.removeChannel(ch1); supabase.removeChannel(ch2); supabase.removeChannel(ch3); supabase.removeChannel(ch4); supabase.removeChannel(ch5) }
  }, [])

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
        // Mois en cours : si le jour est passé
        if (ech.jour_du_mois <= todayDay && !existing.has(`${ech.id}_${currentMonth}`)) {
          toInsert.push({
            label: `${ech.label} (auto)`,
            montant: parseFloat(ech.montant),
            par: 'system',
            date: format(new Date(now.getFullYear(), now.getMonth(), Math.min(ech.jour_du_mois, getDaysInMonth(now))), 'yyyy-MM-dd'),
            pinned: false, type: 'depense',
            echeance_id: ech.id, mois_echeance: currentMonth
          })
        }
        // Mois précédent : rattrapage si manquant
        if (!existing.has(`${ech.id}_${prevMonth}`)) {
          toInsert.push({
            label: `${ech.label} (auto)`,
            montant: parseFloat(ech.montant),
            par: 'system',
            date: format(new Date(prevDate.getFullYear(), prevDate.getMonth(), Math.min(ech.jour_du_mois, prevMonthDays)), 'yyyy-MM-dd'),
            pinned: false, type: 'depense',
            echeance_id: ech.id, mois_echeance: prevMonth
          })
        }
      }

      if (toInsert.length > 0) {
        const { error } = await supabase.from('depenses').insert(toInsert)
        if (error) console.error('syncEcheances error:', error)
      }
    } catch (err) {
      console.error('syncEcheances exception:', err)
    }
  }

  async function fetchAll() {
    const [r1, r2, r3, r4, r5] = await Promise.all([
      supabase.from('depenses').select('*').order('created_at', { ascending: false }),
      supabase.from('echeances').select('*').order('jour_du_mois'),
      supabase.from('compte_config').select('*').eq('id', 'main').maybeSingle(),
      supabase.from('versements').select('*').order('created_at', { ascending: false }),
      supabase.from('versement_config').select('*'),
    ])
    if (r1.data) setMouvements(r1.data)
    if (r2.data) setEcheances(r2.data)
    if (r3.data) setSoldeInitial(parseFloat(r3.data.solde_initial) || 0)
    if (r4.data) setVersements(r4.data)
    if (r5.data) setVersementConfigs(r5.data)
    setLoading(false)
  }

  function getUserMensuel(uid) {
    const cfg = versementConfigs.find(c => c.user_id === uid)
    return cfg ? parseFloat(cfg.montant_mensuel) || 0 : 0
  }

  // Calcul du solde
  const totalRevenus = mouvements.filter(m => m.type === 'revenu').reduce((s, m) => s + parseFloat(m.montant || 0), 0)
  const totalDepenses = mouvements.filter(m => m.type === 'depense' || !m.type).reduce((s, m) => s + parseFloat(m.montant || 0), 0)
  const totalVersements = versements.reduce((s, v) => s + parseFloat(v.montant || 0), 0)
  const solde = soldeInitial + totalVersements + totalRevenus - totalDepenses

  // --- Config ---
  async function saveSoldeInitial() {
    const val = parseFloat(soldeInput)
    if (isNaN(val)) return
    const { error } = await supabase.from('compte_config').upsert(
      { id: 'main', solde_initial: val, updated_at: new Date().toISOString() },
      { onConflict: 'id' }
    )
    if (error) { console.error('saveSoldeInitial error:', error); alert('Erreur: ' + error.message); return }
    setEditSolde(false)
    fetchAll()
  }

  async function saveUserMensuel(uid) {
    const val = parseFloat(configInput)
    if (isNaN(val)) return
    const { error } = await supabase.from('versement_config').upsert(
      { user_id: uid, montant_mensuel: val },
      { onConflict: 'user_id' }
    )
    if (error) { console.error('saveUserMensuel error:', error); alert('Erreur: ' + error.message); return }
    setEditingConfig(null)
    setConfigInput('')
    fetchAll()
  }

  // --- Mouvements ---
  async function addMouvement() {
    if (!labelInput.trim() || !montantInput) return
    await supabase.from('depenses').insert({
      label: labelInput.trim(), montant: parseFloat(montantInput),
      par: userId, date: format(new Date(), 'yyyy-MM-dd'),
      pinned: false, type: typeInput
    })
    setLabelInput(''); setMontantInput('')
  }

  async function togglePin(dep) {
    await supabase.from('depenses').update({ pinned: !dep.pinned }).eq('id', dep.id)
  }

  async function deleteMouvement(id) {
    await supabase.from('depenses').delete().eq('id', id)
  }

  // --- Versements ---
  function getVersementForMois(uid, mois) {
    return versements.find(v => v.user_id === uid && v.mois === mois)
  }

  async function openVersementForm(uid) {
    const existing = getVersementForMois(uid, versMois)
    if (existing) {
      // Déjà payé → supprimer
      await supabase.from('versements').delete().eq('id', existing.id)
      fetchAll()
      return
    }
    setVersementForm({
      user_id: uid,
      montant: String(getUserMensuel(uid)),
      date: format(new Date(), 'yyyy-MM-dd')
    })
  }

  async function submitVersement() {
    if (!versementForm) return
    const montant = parseFloat(versementForm.montant)
    if (isNaN(montant) || montant <= 0) return
    const { error } = await supabase.from('versements').insert({
      user_id: versementForm.user_id,
      mois: versMois,
      montant,
      date_versement: versementForm.date || null
    })
    if (error) { console.error('submitVersement error:', error); alert('Erreur: ' + error.message); return }
    setVersementForm(null)
    fetchAll()
  }

  // Mois navigation
  function shiftMois(delta) {
    const [y, m] = versMois.split('-').map(Number)
    const d = new Date(y, m - 1 + delta, 1)
    setVersMois(format(d, 'yyyy-MM'))
  }
  const versMoisLabel = (() => {
    const [y, m] = versMois.split('-').map(Number)
    return `${MONTHS_FR[m - 1]} ${y}`
  })()
  const versementsDuMois = PROFILES.map(p => ({
    profile: p,
    versement: getVersementForMois(p.id, versMois),
    mensuel: getUserMensuel(p.id)
  }))
  const totalMois = versementsDuMois.filter(v => v.versement).reduce((s, v) => s + parseFloat(v.versement.montant || 0), 0)
  const attenduMois = PROFILES.reduce((s, p) => s + getUserMensuel(p.id), 0)

  // --- Échéances ---
  async function addEcheance() {
    if (!newEch.label || !newEch.montant || !newEch.jour) return
    await supabase.from('echeances').insert({
      label: newEch.label, montant: parseFloat(newEch.montant),
      jour_du_mois: parseInt(newEch.jour), actif: true
    })
    setNewEch({ label: '', montant: '', jour: '' })
  }

  async function toggleEcheance(ech) {
    await supabase.from('echeances').update({ actif: !ech.actif }).eq('id', ech.id)
  }

  async function deleteEcheance(id) {
    await supabase.from('echeances').delete().eq('id', id)
  }

  async function pinEcheanceDashboard(ech, hours) {
    await supabase.from('echeances').update({
      pinned_dashboard: true, pin_duration_hours: hours, pin_started_at: new Date().toISOString()
    }).eq('id', ech.id)
    setPinPicker(null)
  }

  async function unpinEcheanceDashboard(ech) {
    await supabase.from('echeances').update({ pinned_dashboard: false, pin_duration_hours: null, pin_started_at: null }).eq('id', ech.id)
  }

  const today = new Date()
  const todayDay = getDate(today)

  const alerts = echeances.filter(e => {
    if (!e.actif) return false
    let diff = e.jour_du_mois - todayDay
    if (diff < 0) { const dim = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate(); diff += dim }
    return diff >= 0 && diff <= 5
  })

  const filtered = mouvements.filter(m => {
    if (subTab === 'revenus') return m.type === 'revenu'
    if (subTab === 'depenses') return m.type === 'depense' || !m.type
    return true
  })

  const sorted = [...filtered].sort((a, b) => {
    if (a.pinned && !b.pinned) return -1
    if (!a.pinned && b.pinned) return 1
    return 0
  })

  if (loading) return <div className="p-6 text-center text-gray-400">Chargement…</div>

  return (
    <div className="p-4 page-enter">

      {/* Solde flottant */}
      <div className="sticky top-0 z-5 -mx-4 px-4 py-3 mb-3"
        style={{ background: 'linear-gradient(to bottom, #FAF6F0 80%, transparent)' }}>
        <div className="bg-white rounded-2xl border border-stone-100 p-4 shadow-sm">
          <div className="flex justify-between items-center mb-2">
            <span className="text-sm text-gray-500">Solde du compte</span>
            <span className={`text-2xl font-bold ${solde >= 0 ? 'text-emerald-600' : 'text-red-500'}`}>
              {solde >= 0 ? '+' : ''}{solde.toFixed(2)} €
            </span>
          </div>
          <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-gray-400 border-t border-stone-50 pt-2">
            <div className="flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-stone-300" />
              Départ : {soldeInitial.toFixed(2)} €
              <button onClick={() => { setEditSolde(!editSolde); setSoldeInput(String(soldeInitial)) }}
                className="ml-0.5 text-nid-warm">✎</button>
            </div>
            <div className="flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-blue-400" />
              Versements : {totalVersements.toFixed(2)} €
            </div>
            <div className="flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-emerald-400" />
              Revenus : {totalRevenus.toFixed(2)} €
            </div>
            <div className="flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-red-400" />
              Dépenses : {totalDepenses.toFixed(2)} €
            </div>
            <div className="flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-amber-400" />
              Dont échéances : {mouvements.filter(m => m.echeance_id).reduce((s, m) => s + parseFloat(m.montant || 0), 0).toFixed(2)} €
            </div>
          </div>
          {editSolde && (
            <div className="flex gap-2 mt-3 pt-3 border-t border-stone-100">
              <input value={soldeInput} onChange={e => setSoldeInput(e.target.value)}
                type="number" step="0.01" placeholder="Solde de départ €" autoFocus
                className="flex-1 border border-stone-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:border-nid-accent" />
              <button onClick={saveSoldeInitial}
                className="px-4 py-2 rounded-xl text-sm font-medium text-white active:scale-95"
                style={{ background: '#8B5E3C' }}>OK</button>
              <button onClick={() => setEditSolde(false)}
                className="px-3 py-2 rounded-xl text-sm text-gray-400 border border-stone-200">✕</button>
            </div>
          )}
        </div>
      </div>

      {/* Alertes J-5 */}
      {alerts.length > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 mb-3">
          <div className="flex items-center gap-2 mb-2">
            <span className="text-lg pulse">⏰</span>
            <span className="text-sm font-semibold text-amber-800">Prélèvements à venir</span>
          </div>
          {alerts.map(e => {
            let diff = e.jour_du_mois - todayDay
            if (diff < 0) { const dim = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate(); diff += dim }
            return (
              <div key={e.id} className="flex justify-between items-center py-1.5">
                <span className="text-sm text-amber-900">{e.label}</span>
                <div className="flex items-center gap-3">
                  <span className="text-xs px-2 py-0.5 rounded-full bg-amber-200 text-amber-800">
                    {diff === 0 ? "Aujourd'hui" : `J-${diff}`}
                  </span>
                  <span className="text-sm font-semibold text-amber-900">{parseFloat(e.montant).toFixed(2)} €</span>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* Onglets */}
      <div className="flex gap-1.5 mb-4">
        {[
          { id: 'mouvements', label: 'Mouvements' },
          { id: 'versements', label: 'Versements' },
          { id: 'echeances', label: 'Échéances' },
        ].map(t => (
          <button key={t.id} onClick={() => setTab(t.id)}
            className="flex-1 py-2.5 rounded-xl text-sm font-medium border transition-all"
            style={tab === t.id
              ? { background: '#8B5E3C', color: 'white', borderColor: '#8B5E3C' }
              : { background: 'white', color: '#6B7280', borderColor: '#E5E7EB' }}>
            {t.label}
          </button>
        ))}
      </div>

      {/* ===================== MOUVEMENTS ===================== */}
      {tab === 'mouvements' && (
        <>
          <div className="bg-white rounded-2xl border border-stone-100 p-4 mb-4">
            <div className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-3">Nouveau mouvement</div>
            <div className="flex gap-2 mb-3">
              <button onClick={() => setTypeInput('revenu')}
                className="flex-1 py-2 rounded-xl text-sm font-medium border transition-all"
                style={typeInput === 'revenu'
                  ? { background: '#059669', color: 'white', borderColor: '#059669' }
                  : { background: 'white', color: '#6B7280', borderColor: '#E5E7EB' }}>
                ▲ Revenu
              </button>
              <button onClick={() => setTypeInput('depense')}
                className="flex-1 py-2 rounded-xl text-sm font-medium border transition-all"
                style={typeInput === 'depense'
                  ? { background: '#DC2626', color: 'white', borderColor: '#DC2626' }
                  : { background: 'white', color: '#6B7280', borderColor: '#E5E7EB' }}>
                ▼ Dépense
              </button>
            </div>
            <input value={labelInput} onChange={e => setLabelInput(e.target.value)}
              placeholder={typeInput === 'revenu' ? 'Libellé (ex : loyer perçu)' : 'Libellé (ex : taxe foncière)'}
              className="w-full border border-stone-200 rounded-xl px-3 py-2.5 text-sm mb-2 focus:outline-none focus:border-nid-accent" />
            <div className="flex gap-2">
              <input value={montantInput} onChange={e => setMontantInput(e.target.value)}
                type="number" placeholder="Montant €" step="0.01"
                className="flex-1 border border-stone-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:border-nid-accent"
                onKeyDown={e => e.key === 'Enter' && addMouvement()} />
              <button onClick={addMouvement}
                className="px-5 py-2.5 rounded-xl text-sm font-medium text-white transition active:scale-95"
                style={{ background: typeInput === 'revenu' ? '#059669' : '#8B5E3C' }}>Ajouter</button>
            </div>
          </div>

          <div className="flex gap-1 mb-3">
            {[{ id: 'tous', label: 'Tous' }, { id: 'revenus', label: '▲ Revenus' }, { id: 'depenses', label: '▼ Dépenses' }].map(s => (
              <button key={s.id} onClick={() => setSubTab(s.id)}
                className="flex-1 py-1.5 rounded-lg text-xs font-medium transition"
                style={subTab === s.id ? { background: '#F5EDD8', color: '#8B5E3C' } : { color: '#9CA3AF' }}>
                {s.label}
              </button>
            ))}
          </div>

          <div className="space-y-2">
            {sorted.map(m => {
              const prof = getProfile(m.par)
              const isRevenu = m.type === 'revenu'
              return (
                <div key={m.id} className="bg-white rounded-2xl border p-4 transition"
                  style={{ borderColor: m.pinned ? '#C4873B' : '#F0EAE0', borderLeftWidth: 3,
                    borderLeftColor: m.pinned ? '#C4873B' : isRevenu ? '#059669' : '#EF4444' }}>
                  <div className="flex justify-between items-start">
                    <div className="flex-1">
                      <div className="flex items-center gap-2">
                        {m.pinned && <span className="text-sm">📌</span>}
                        {m.echeance_id && <span className="text-xs px-1.5 py-0.5 rounded bg-amber-100 text-amber-700">⚡ auto</span>}
                        <span className="text-sm font-semibold text-gray-800">{m.label}</span>
                      </div>
                      <div className="flex items-center gap-2 mt-1">
                        <span className="text-xs px-2 py-0.5 rounded-full" style={{ background: prof.bg, color: prof.color }}>
                          {prof.petIcon} {prof.name}
                        </span>
                        <span className="text-xs text-gray-400">
                          {m.date ? format(parseISO(m.date), 'd MMM', { locale: fr }) : ''}
                        </span>
                      </div>
                    </div>
                    <div className="text-lg font-semibold ml-4" style={{ color: isRevenu ? '#059669' : '#EF4444' }}>
                      {isRevenu ? '+' : '−'}{parseFloat(m.montant).toFixed(2)} €
                    </div>
                  </div>
                  <div className="flex gap-2 mt-3">
                    <button onClick={() => togglePin(m)}
                      className="flex-1 py-1.5 text-xs rounded-lg border border-stone-200 text-gray-500 bg-stone-50 active:bg-stone-100">
                      {m.pinned ? 'Désépingler' : '📌 Épingler'}
                    </button>
                    <button onClick={() => deleteMouvement(m.id)}
                      className="flex-1 py-1.5 text-xs rounded-lg border border-red-100 text-red-400 bg-red-50 active:bg-red-100">
                      Supprimer
                    </button>
                  </div>
                </div>
              )
            })}
            {sorted.length === 0 && <div className="text-center text-gray-400 text-sm py-8">Aucun mouvement</div>}
          </div>
        </>
      )}

      {/* ===================== VERSEMENTS ===================== */}
      {tab === 'versements' && (
        <>
          {/* Config par associé */}
          <div className="bg-white rounded-2xl border border-stone-100 p-4 mb-4">
            <div className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-3">Montant mensuel par associé</div>
            {PROFILES.map(p => {
              const mensuel = getUserMensuel(p.id)
              const isEditing = editingConfig === p.id
              return (
                <div key={p.id} className="flex items-center justify-between py-2.5 border-b border-stone-50 last:border-0">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-full flex items-center justify-center text-sm" style={{ background: p.bg }}>{p.petIcon}</div>
                    <span className="text-sm font-medium text-gray-700">{p.name}</span>
                  </div>
                  {isEditing ? (
                    <div className="flex items-center gap-1.5">
                      <input value={configInput} onChange={e => setConfigInput(e.target.value)}
                        type="number" step="0.01" autoFocus
                        className="w-24 border border-stone-200 rounded-lg px-2 py-1.5 text-sm text-right focus:outline-none focus:border-nid-accent"
                        onKeyDown={e => e.key === 'Enter' && saveUserMensuel(p.id)} />
                      <span className="text-xs text-gray-400">€</span>
                      <button onClick={() => saveUserMensuel(p.id)}
                        className="px-2 py-1 rounded-lg text-xs text-white" style={{ background: '#2563EB' }}>OK</button>
                      <button onClick={() => setEditingConfig(null)}
                        className="px-2 py-1 rounded-lg text-xs text-gray-400 border border-stone-200">✕</button>
                    </div>
                  ) : (
                    <button onClick={() => { setEditingConfig(p.id); setConfigInput(String(mensuel)) }}
                      className="flex items-center gap-1.5 text-sm font-semibold text-blue-600 px-2 py-1 rounded-lg hover:bg-blue-50 transition">
                      {mensuel.toFixed(2)} € <span className="text-xs text-gray-400">✎</span>
                    </button>
                  )}
                </div>
              )
            })}
            <div className="flex justify-between items-center pt-3 mt-1 border-t border-stone-100">
              <span className="text-xs text-gray-400">Total attendu / mois</span>
              <span className="text-sm font-semibold text-blue-600">{attenduMois.toFixed(2)} €</span>
            </div>
          </div>

          {/* Mois navigation */}
          <div className="flex items-center justify-between mb-4">
            <button onClick={() => shiftMois(-1)}
              className="w-10 h-10 flex items-center justify-center rounded-full bg-white border border-stone-200 text-lg text-gray-500 active:bg-stone-100">‹</button>
            <h3 className="text-base font-semibold text-gray-800">{versMoisLabel}</h3>
            <button onClick={() => shiftMois(1)}
              className="w-10 h-10 flex items-center justify-center rounded-full bg-white border border-stone-200 text-lg text-gray-500 active:bg-stone-100">›</button>
          </div>

          {/* Grille associés du mois */}
          <div className="bg-white rounded-2xl border border-stone-100 p-4 mb-4">
            {versementsDuMois.map(({ profile: p, versement, mensuel }) => {
              const paid = !!versement
              return (
                <div key={p.id} className="py-3 border-b border-stone-50 last:border-0">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-full flex items-center justify-center text-lg" style={{ background: p.bg }}>{p.petIcon}</div>
                      <div>
                        <div className="text-sm font-medium text-gray-800">{p.name}</div>
                        <div className="text-xs text-gray-400">{mensuel.toFixed(2)} € attendu</div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {paid && versement.date_versement && (
                        <span className="text-xs text-gray-400">
                          {format(parseISO(versement.date_versement), 'd MMM', { locale: fr })}
                        </span>
                      )}
                      {paid ? (
                        <button onClick={() => openVersementForm(p.id)}
                          className="px-3 py-1.5 rounded-xl text-sm font-medium transition active:scale-95"
                          style={{ background: '#ECFDF5', color: '#059669', border: '1px solid #BBF7D0' }}>
                          ✓ {parseFloat(versement.montant).toFixed(2)} €
                        </button>
                      ) : (
                        <button onClick={() => openVersementForm(p.id)}
                          className="px-3 py-1.5 rounded-xl text-sm font-medium transition active:scale-95"
                          style={{ background: '#FEF2F2', color: '#DC2626', border: '1px solid #FECACA' }}>
                          En attente
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Formulaire versement inline */}
                  {versementForm && versementForm.user_id === p.id && !paid && (
                    <div className="mt-3 pt-3 border-t border-stone-100 flex flex-wrap gap-2 items-end">
                      <div className="flex-1 min-w-[100px]">
                        <label className="text-xs text-gray-400 mb-1 block">Montant €</label>
                        <input value={versementForm.montant}
                          onChange={e => setVersementForm(f => ({ ...f, montant: e.target.value }))}
                          type="number" step="0.01"
                          className="w-full border border-stone-200 rounded-lg px-2.5 py-2 text-sm focus:outline-none focus:border-nid-accent" />
                      </div>
                      <div className="flex-1 min-w-[120px]">
                        <label className="text-xs text-gray-400 mb-1 block">Date du versement</label>
                        <input value={versementForm.date}
                          onChange={e => setVersementForm(f => ({ ...f, date: e.target.value }))}
                          type="date"
                          className="w-full border border-stone-200 rounded-lg px-2.5 py-2 text-sm focus:outline-none focus:border-nid-accent" />
                      </div>
                      <div className="flex gap-1.5">
                        <button onClick={submitVersement}
                          className="px-4 py-2 rounded-lg text-sm font-medium text-white active:scale-95"
                          style={{ background: '#059669' }}>Valider</button>
                        <button onClick={() => setVersementForm(null)}
                          className="px-3 py-2 rounded-lg text-sm text-gray-400 border border-stone-200">✕</button>
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
          </div>

          {/* Récap du mois */}
          <div className="rounded-2xl p-4 border"
            style={{
              background: totalMois >= attenduMois && attenduMois > 0 ? '#ECFDF5' : '#FEF3E2',
              borderColor: totalMois >= attenduMois && attenduMois > 0 ? '#BBF7D0' : '#FDE68A'
            }}>
            <div className="flex justify-between items-center">
              <div className="text-sm text-gray-600">Reçu ce mois</div>
              <div className="text-lg font-semibold"
                style={{ color: totalMois >= attenduMois && attenduMois > 0 ? '#059669' : '#D97706' }}>
                {totalMois.toFixed(2)} € / {attenduMois.toFixed(2)} €
              </div>
            </div>
            <div className="mt-2 h-2 bg-white rounded-full overflow-hidden">
              <div className="h-full rounded-full transition-all duration-500"
                style={{
                  width: attenduMois > 0 ? `${Math.min(100, totalMois / attenduMois * 100)}%` : '0%',
                  background: totalMois >= attenduMois && attenduMois > 0 ? '#059669' : '#F59E0B'
                }} />
            </div>
          </div>

          {/* Historique */}
          <div className="mt-4">
            <div className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-2">Historique des versements</div>
            <div className="space-y-1.5">
              {versements.slice(0, 12).map(v => {
                const vp = getProfile(v.user_id)
                return (
                  <div key={v.id} className="bg-white rounded-xl border border-stone-100 px-3 py-2 flex justify-between items-center">
                    <div className="flex items-center gap-2">
                      <span className="text-xs px-2 py-0.5 rounded-full" style={{ background: vp.bg, color: vp.color }}>
                        {vp.petIcon} {vp.name}
                      </span>
                      <span className="text-xs text-gray-400">{v.mois}</span>
                      {v.date_versement && (
                        <span className="text-xs text-gray-300">· {format(parseISO(v.date_versement), 'd MMM', { locale: fr })}</span>
                      )}
                    </div>
                    <span className="text-sm font-semibold text-blue-600">+{parseFloat(v.montant).toFixed(2)} €</span>
                  </div>
                )
              })}
              {versements.length === 0 && <div className="text-center text-gray-400 text-sm py-4">Aucun versement</div>}
            </div>
          </div>
        </>
      )}

      {/* ===================== ÉCHÉANCES ===================== */}
      {tab === 'echeances' && (
        <>
          <div className="bg-white rounded-2xl border border-stone-100 p-4 mb-4">
            <div className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-3">Nouvelle échéance</div>
            <input value={newEch.label} onChange={e => setNewEch(n => ({ ...n, label: e.target.value }))}
              placeholder="Libellé (ex : EDF)"
              className="w-full border border-stone-200 rounded-xl px-3 py-2.5 text-sm mb-2 focus:outline-none focus:border-nid-accent" />
            <div className="flex gap-2">
              <input value={newEch.montant} onChange={e => setNewEch(n => ({ ...n, montant: e.target.value }))}
                type="number" placeholder="Montant €"
                className="flex-1 border border-stone-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:border-nid-accent" />
              <input value={newEch.jour} onChange={e => setNewEch(n => ({ ...n, jour: e.target.value }))}
                type="number" min="1" max="31" placeholder="Jour"
                className="w-20 border border-stone-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:border-nid-accent" />
              <button onClick={addEcheance}
                className="px-4 py-2.5 rounded-xl text-sm font-medium text-white transition active:scale-95"
                style={{ background: '#8B5E3C' }}>+</button>
            </div>
          </div>
          <div className="space-y-2">
            {echeances.map(e => {
              let diff = e.jour_du_mois - todayDay
              if (diff < 0) { const dim = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate(); diff += dim }
              const isAlert = diff <= 5
              const isPinnedDash = e.pinned_dashboard
              return (
                <div key={e.id} className="bg-white rounded-2xl border p-4"
                  style={{ borderColor: isAlert && e.actif ? '#FCD34D' : isPinnedDash ? '#C4873B' : '#F0EAE0', opacity: e.actif ? 1 : 0.5 }}>
                  <div className="flex justify-between items-center">
                    <div>
                      <div className="flex items-center gap-2">
                        {isPinnedDash && <span className="text-sm">📌</span>}
                        <span className="text-sm font-semibold text-gray-800">{e.label}</span>
                        {isAlert && e.actif && <span className="text-xs px-2 py-0.5 rounded-full bg-amber-100 text-amber-700 pulse">J-{diff}</span>}
                      </div>
                      <div className="text-xs text-gray-400 mt-0.5">Le {e.jour_du_mois} de chaque mois</div>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="font-semibold text-nid-warm">{parseFloat(e.montant).toFixed(2)} €</span>
                      <button onClick={() => toggleEcheance(e)} className={`toggle-switch ${e.actif ? 'on' : ''}`} />
                    </div>
                  </div>
                  <div className="flex gap-2 mt-3">
                    {isPinnedDash ? (
                      <button onClick={() => unpinEcheanceDashboard(e)}
                        className="flex-1 py-1.5 text-xs rounded-lg border border-amber-200 text-amber-700 bg-amber-50 active:bg-amber-100">
                        Retirer du tableau de bord
                      </button>
                    ) : (
                      <button onClick={() => setPinPicker(pinPicker === e.id ? null : e.id)}
                        className="flex-1 py-1.5 text-xs rounded-lg border border-stone-200 text-gray-500 bg-stone-50 active:bg-stone-100">
                        📌 Épingler sur le tableau de bord
                      </button>
                    )}
                    <button onClick={() => deleteEcheance(e.id)}
                      className="py-1.5 px-3 text-xs rounded-lg border border-red-100 text-red-400 bg-red-50 active:bg-red-100">✕</button>
                  </div>
                  {pinPicker === e.id && (
                    <div className="mt-3 pt-3 border-t border-stone-100">
                      <div className="text-xs text-gray-400 mb-2">Durée sur le tableau de bord :</div>
                      <div className="flex flex-wrap gap-2">
                        {PIN_DURATIONS.map(d => (
                          <button key={d.hours} onClick={() => pinEcheanceDashboard(e, d.hours)}
                            className="px-3 py-1.5 text-xs rounded-lg border border-stone-200 bg-white text-gray-600 active:bg-stone-100">
                            {d.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </>
      )}
    </div>
  )
}
