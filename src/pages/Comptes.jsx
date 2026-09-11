import { useState, useEffect } from 'react'
import { supabase } from '../lib/supabase'
import { getProfile, PROFILES, MONTHS_FR } from '../lib/profiles'
import { format, parseISO, getDate } from 'date-fns'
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
  const [soldeInitial, setSoldeInitial] = useState(0)
  const [versementMensuel, setVersementMensuel] = useState(0)
  const [editSolde, setEditSolde] = useState(false)
  const [editVersement, setEditVersement] = useState(false)
  const [soldeInput, setSoldeInput] = useState('')
  const [versementInput, setVersementInput] = useState('')
  const [tab, setTab] = useState('mouvements')
  const [subTab, setSubTab] = useState('tous')
  const [labelInput, setLabelInput] = useState('')
  const [montantInput, setMontantInput] = useState('')
  const [typeInput, setTypeInput] = useState('depense')
  const [newEch, setNewEch] = useState({ label: '', montant: '', jour: '' })
  const [loading, setLoading] = useState(true)
  const [pinPicker, setPinPicker] = useState(null)
  const [versMois, setVersMois] = useState(format(new Date(), 'yyyy-MM'))

  useEffect(() => {
    fetchAll()
    const ch1 = supabase.channel('dep3').on('postgres_changes', { event: '*', schema: 'public', table: 'depenses' }, fetchAll).subscribe()
    const ch2 = supabase.channel('ech3').on('postgres_changes', { event: '*', schema: 'public', table: 'echeances' }, fetchAll).subscribe()
    const ch3 = supabase.channel('cfg3').on('postgres_changes', { event: '*', schema: 'public', table: 'compte_config' }, fetchAll).subscribe()
    const ch4 = supabase.channel('vers3').on('postgres_changes', { event: '*', schema: 'public', table: 'versements' }, fetchAll).subscribe()
    return () => { supabase.removeChannel(ch1); supabase.removeChannel(ch2); supabase.removeChannel(ch3); supabase.removeChannel(ch4) }
  }, [])

  async function fetchAll() {
    const [r1, r2, r3, r4] = await Promise.all([
      supabase.from('depenses').select('*').order('created_at', { ascending: false }),
      supabase.from('echeances').select('*').order('jour_du_mois'),
      supabase.from('compte_config').select('*').eq('id', 'main').maybeSingle(),
      supabase.from('versements').select('*').order('created_at', { ascending: false }),
    ])
    if (r1.data) setMouvements(r1.data)
    if (r2.data) setEcheances(r2.data)
    if (r3.data) {
      setSoldeInitial(parseFloat(r3.data.solde_initial) || 0)
      setVersementMensuel(parseFloat(r3.data.versement_mensuel) || 0)
    }
    if (r4.data) setVersements(r4.data)
    setLoading(false)
  }

  // Calcul du solde
  const totalRevenus = mouvements
    .filter(m => m.type === 'revenu')
    .reduce((s, m) => s + parseFloat(m.montant || 0), 0)
  const totalDepenses = mouvements
    .filter(m => m.type === 'depense' || !m.type)
    .reduce((s, m) => s + parseFloat(m.montant || 0), 0)
  const totalVersements = versements
    .reduce((s, v) => s + parseFloat(v.montant || 0), 0)
  const solde = soldeInitial + totalVersements + totalRevenus - totalDepenses

  // --- Config ---
  async function saveSoldeInitial() {
    const val = parseFloat(soldeInput)
    if (isNaN(val)) return
    await supabase.from('compte_config').upsert({ id: 'main', solde_initial: val, updated_at: new Date().toISOString() })
    setEditSolde(false)
  }

  async function saveVersementMensuel() {
    const val = parseFloat(versementInput)
    if (isNaN(val)) return
    await supabase.from('compte_config').upsert({ id: 'main', versement_mensuel: val, updated_at: new Date().toISOString() })
    setEditVersement(false)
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

  async function toggleVersement(uid, mois) {
    const existing = getVersementForMois(uid, mois)
    if (existing) {
      await supabase.from('versements').delete().eq('id', existing.id)
    } else {
      await supabase.from('versements').insert({
        user_id: uid, mois, montant: versementMensuel
      })
    }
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
    versement: getVersementForMois(p.id, versMois)
  }))
  const totalMois = versementsDuMois.filter(v => v.versement).reduce((s, v) => s + parseFloat(v.versement.montant || 0), 0)
  const attenduMois = versementMensuel * PROFILES.length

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
      pinned_dashboard: true, pin_duration_hours: hours,
      pin_started_at: new Date().toISOString()
    }).eq('id', ech.id)
    setPinPicker(null)
  }

  async function unpinEcheanceDashboard(ech) {
    await supabase.from('echeances').update({
      pinned_dashboard: false, pin_duration_hours: null, pin_started_at: null
    }).eq('id', ech.id)
  }

  const today = new Date()
  const todayDay = getDate(today)

  // Alertes J-5
  const alerts = echeances.filter(e => {
    if (!e.actif) return false
    let diff = e.jour_du_mois - todayDay
    if (diff < 0) { const dim = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate(); diff += dim }
    return diff >= 0 && diff <= 5
  })

  // Filtrage mouvements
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

      {/* Onglets principaux */}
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
            {[
              { id: 'tous', label: 'Tous' },
              { id: 'revenus', label: `▲ Revenus` },
              { id: 'depenses', label: `▼ Dépenses` },
            ].map(s => (
              <button key={s.id} onClick={() => setSubTab(s.id)}
                className="flex-1 py-1.5 rounded-lg text-xs font-medium transition"
                style={subTab === s.id
                  ? { background: '#F5EDD8', color: '#8B5E3C' }
                  : { color: '#9CA3AF' }}>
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
                  style={{
                    borderColor: m.pinned ? '#C4873B' : '#F0EAE0',
                    borderLeftWidth: 3,
                    borderLeftColor: m.pinned ? '#C4873B' : isRevenu ? '#059669' : '#EF4444'
                  }}>
                  <div className="flex justify-between items-start">
                    <div className="flex-1">
                      <div className="flex items-center gap-2">
                        {m.pinned && <span className="text-sm">📌</span>}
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
                    <div className="text-lg font-semibold ml-4"
                      style={{ color: isRevenu ? '#059669' : '#EF4444' }}>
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
            {sorted.length === 0 && (
              <div className="text-center text-gray-400 text-sm py-8">Aucun mouvement</div>
            )}
          </div>
        </>
      )}

      {/* ===================== VERSEMENTS ===================== */}
      {tab === 'versements' && (
        <>
          {/* Config montant mensuel */}
          <div className="bg-white rounded-2xl border border-stone-100 p-4 mb-4">
            <div className="flex justify-between items-center">
              <div>
                <div className="text-xs font-semibold text-gray-400 uppercase tracking-wide">Versement mensuel / associé</div>
                <div className="text-lg font-semibold text-blue-600 mt-1">{versementMensuel.toFixed(2)} €</div>
              </div>
              <button onClick={() => { setEditVersement(!editVersement); setVersementInput(String(versementMensuel)) }}
                className="px-3 py-1.5 rounded-xl text-sm border border-stone-200 text-gray-500 active:bg-stone-100">
                Modifier
              </button>
            </div>
            {editVersement && (
              <div className="flex gap-2 mt-3 pt-3 border-t border-stone-100">
                <input value={versementInput} onChange={e => setVersementInput(e.target.value)}
                  type="number" step="0.01" placeholder="Montant mensuel €" autoFocus
                  className="flex-1 border border-stone-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:border-nid-accent" />
                <button onClick={saveVersementMensuel}
                  className="px-4 py-2 rounded-xl text-sm font-medium text-white active:scale-95"
                  style={{ background: '#2563EB' }}>OK</button>
                <button onClick={() => setEditVersement(false)}
                  className="px-3 py-2 rounded-xl text-sm text-gray-400 border border-stone-200">✕</button>
              </div>
            )}
          </div>

          {/* Mois navigation */}
          <div className="flex items-center justify-between mb-4">
            <button onClick={() => shiftMois(-1)}
              className="w-10 h-10 flex items-center justify-center rounded-full bg-white border border-stone-200 text-lg text-gray-500 active:bg-stone-100">‹</button>
            <h3 className="text-base font-semibold text-gray-800">{versMoisLabel}</h3>
            <button onClick={() => shiftMois(1)}
              className="w-10 h-10 flex items-center justify-center rounded-full bg-white border border-stone-200 text-lg text-gray-500 active:bg-stone-100">›</button>
          </div>

          {/* Grille associés */}
          <div className="bg-white rounded-2xl border border-stone-100 p-4 mb-4">
            {versementsDuMois.map(({ profile: p, versement }) => {
              const paid = !!versement
              return (
                <div key={p.id} className="flex items-center justify-between py-3 border-b border-stone-50 last:border-0">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-full flex items-center justify-center text-lg"
                      style={{ background: p.bg }}>{p.petIcon}</div>
                    <div>
                      <div className="text-sm font-medium text-gray-800">{p.name}</div>
                      <div className="text-xs text-gray-400">{versementMensuel.toFixed(2)} € attendu</div>
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    {paid && (
                      <span className="text-xs text-gray-400">
                        {versement.created_at ? format(new Date(versement.created_at), 'd MMM', { locale: fr }) : ''}
                      </span>
                    )}
                    <button onClick={() => toggleVersement(p.id, versMois)}
                      className="px-4 py-2 rounded-xl text-sm font-medium transition active:scale-95"
                      style={paid
                        ? { background: '#ECFDF5', color: '#059669', border: '1px solid #BBF7D0' }
                        : { background: '#FEF2F2', color: '#DC2626', border: '1px solid #FECACA' }}>
                      {paid ? '✓ Reçu' : '✗ En attente'}
                    </button>
                  </div>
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

          {/* Historique récent */}
          <div className="mt-4">
            <div className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-2">Historique des versements</div>
            <div className="space-y-1.5">
              {versements.slice(0, 10).map(v => {
                const vp = getProfile(v.user_id)
                return (
                  <div key={v.id} className="bg-white rounded-xl border border-stone-100 px-3 py-2 flex justify-between items-center">
                    <div className="flex items-center gap-2">
                      <span className="text-xs px-2 py-0.5 rounded-full" style={{ background: vp.bg, color: vp.color }}>
                        {vp.petIcon} {vp.name}
                      </span>
                      <span className="text-xs text-gray-400">{v.mois}</span>
                    </div>
                    <span className="text-sm font-semibold text-blue-600">+{parseFloat(v.montant).toFixed(2)} €</span>
                  </div>
                )
              })}
              {versements.length === 0 && (
                <div className="text-center text-gray-400 text-sm py-4">Aucun versement enregistré</div>
              )}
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
                      <button onClick={() => toggleEcheance(e)}
                        className={`toggle-switch ${e.actif ? 'on' : ''}`} />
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
                      className="py-1.5 px-3 text-xs rounded-lg border border-red-100 text-red-400 bg-red-50 active:bg-red-100">
                      ✕
                    </button>
                  </div>
                  {pinPicker === e.id && (
                    <div className="mt-3 pt-3 border-t border-stone-100">
                      <div className="text-xs text-gray-400 mb-2">Durée d'affichage sur le tableau de bord :</div>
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
