import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, AppState, BackHandler, FlatList, KeyboardAvoidingView, Platform,
  Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View, Vibration, Linking,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { setAudioModeAsync, useAudioPlayer } from 'expo-audio';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { api, ApiError, Action, Detail, Incident, IncidentStatus, Measurement, Notice, Session, Role } from '../src/api';
import * as Notifications from 'expo-notifications';
import { readSessionToken, saveSessionToken, clearSessionToken } from '../src/session';
import { registerPushDevice, clearDeliveredNotifications } from '../src/push';

const colors = { bg: '#0b1423', card: '#142237', edge: '#263b52', text: '#f2f7ff', muted: '#a4b5c9', cyan: '#63e2ed', green: '#91e2ba', amber: '#ffd18d', red: '#ffb4bb' };
const labels: Record<IncidentStatus, string> = { open: 'Ouvert', acknowledged: 'Acquitté', resolved: 'Résolu' };
const events: Record<string, string> = { created: 'Incident créé', acknowledged: 'Incident acquitté', resolved: 'Incident clôturé', comment: 'Commentaire', excursion: 'Excursion de température' };
const date = (value: string) => new Date(value).toLocaleString('fr-FR');
const errorText = (e: unknown) => e instanceof Error ? e.message : 'Connexion impossible.';

function Button({ title, onPress, disabled = false, variant = 'primary' }: {
  title: string; onPress: () => void; disabled?: boolean; variant?: 'primary' | 'secondary' | 'danger';
}) {
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled }} onPress={onPress} disabled={disabled}
    style={({ pressed }) => [s.button, variant === 'secondary' && s.secondary, variant === 'danger' && s.danger, (pressed || disabled) && { opacity: 0.55 }]}>
    <Text style={[s.buttonText, variant !== 'primary' && { color: colors.text }]}>{title}</Text>
  </Pressable>;
}

function Badge({ status }: { status: IncidentStatus }) {
  const color = status === 'open' ? colors.red : status === 'acknowledged' ? colors.amber : colors.green;
  return <View style={[s.badge, { borderColor: color }]}><Text style={{ color, fontWeight: '700', fontSize: 12 }}>{labels[status]}</Text></View>;
}

export default function Home() {
  const [session, setSession] = useState<Session | null>(null);
  const current = useRef<Session | null>(null);
  const [restoring, setRestoring] = useState(true);
  const [restoreError, setRestoreError] = useState('');
  const checking = useRef(false);
  const epoch = useRef(0);

  async function clearSession() {
    epoch.current++;
    current.current = null;
    setSession(null); setRestoreError('');
    try { await clearSessionToken(); } catch { /* A revoked token cannot be reused. */ }
    await clearDeliveredNotifications();
  }

  async function onLogin(value: Session) {
    await saveSessionToken(value.token);
    epoch.current++;
    current.current = value; setSession(value); setRestoreError('');
  }

  async function verify(initial = false) {
    if (checking.current) return;
    checking.current = true;
    const run = epoch.current;
    if (initial) { setRestoring(true); setRestoreError(''); }
    try {
      const token = current.current?.token ?? (initial ? await readSessionToken() : null);
      if (!token || run !== epoch.current) return;
      const profile = await api<{ username: string; role: Role }>('/api/me', token);
      if (run !== epoch.current) return;
      if (!['admin', 'technician'].includes(profile.role)) throw new ApiError(403, 'Compte non autorisé.');
      const verified = { username: profile.username, role: profile.role, token };
      current.current = verified; setSession(verified); setRestoreError('');
    } catch (e) {
      if (run !== epoch.current) return;
      if (e instanceof ApiError && (e.status === 401 || e.status === 403)) {
        await clearSession();
      } else if (initial) {
        // Network/backend failure is not logout. Retain the token and retry.
        setRestoreError('Session non vérifiée. Vérifiez votre connexion puis réessayez.');
      }
    } finally {
      checking.current = false;
      if (initial) setRestoring(false);
    }
  }

  useEffect(() => {
    void verify(true);
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active' && current.current) void verify(false);
    });
    return () => sub.remove();
  }, []);

  return <SafeAreaView style={s.page}>
    {restoring ? <View style={s.login}><ActivityIndicator color={colors.cyan} /><Text style={s.muted}>Restauration de votre session…</Text></View>
      : restoreError ? <View style={s.login}><Text style={s.heading}>Connexion au serveur</Text><Text style={s.muted}>{restoreError}</Text><Button title="Réessayer" onPress={() => { void verify(true); }} /></View>
      : session ? <Workspace key={session.token + ':' + session.role} session={session} signOut={clearSession} verifyRole={() => verify(false)} />
      : <Login onLogin={onLogin} />}
  </SafeAreaView>;
}

function Login({ onLogin }: { onLogin: (session: Session) => Promise<void> }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function login() {
    if (loading || !username.trim() || !password) return;
    setLoading(true); setError('');
    try {
      const result = await api<Session>('/api/login', undefined, { username: username.trim(), password });
      if (!result.token || !['admin', 'technician'].includes(result.role)) throw new Error('Compte non autorisé.');
      await onLogin(result); setPassword('');
    } catch (e) { setError(errorText(e)); } finally { setLoading(false); }
  }

  return <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.login}>
      <View style={s.logo}><Text style={{ fontSize: 34, color: colors.cyan }}>❄</Text></View>
      <Text style={s.brand}>Cold<Text style={{ color: colors.cyan }}>Watch</Text></Text>
      <Text style={s.subtitle}>Surveillance frigorifique</Text>
      <View style={[s.card, { gap: 14, marginTop: 20 }]}>
        <Text style={s.heading}>Connexion</Text>
        <Text style={s.muted}>Utilisez le même compte que sur le site web.</Text>
        <Text style={s.label}>Nom d’utilisateur</Text>
        <TextInput accessibilityLabel="Nom d’utilisateur" style={s.input} value={username} onChangeText={setUsername}
          autoCapitalize="none" autoCorrect={false} autoComplete="username" editable={!loading} placeholder="Nom d’utilisateur" placeholderTextColor={colors.muted} />
        <Text style={s.label}>Mot de passe</Text>
        <TextInput accessibilityLabel="Mot de passe" style={s.input} value={password} onChangeText={setPassword}
          secureTextEntry autoComplete="current-password" editable={!loading} onSubmitEditing={login} placeholder="Mot de passe" placeholderTextColor={colors.muted} />
        {!!error && <Text accessibilityRole="alert" style={s.error}>{error}</Text>}
        <Button title={loading ? 'Connexion…' : 'Se connecter'} onPress={login} disabled={loading || !username.trim() || !password} />
      </View>
    </ScrollView>
  </KeyboardAvoidingView>;
}

function Workspace({ session, signOut, verifyRole }: { session: Session; signOut: () => Promise<void>; verifyRole: () => Promise<void> }) {
  const tech = session.role === 'technician';
  const [rows, setRows] = useState<Incident[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [filter, setFilter] = useState<'all' | IncidentStatus>('all');
  const [view, setView] = useState<'incidents' | 'history'>('incidents');
  const [readings, setReadings] = useState<Measurement[]>([]);
  const [hours, setHours] = useState('24');
  const [error, setError] = useState('');
  const [connected, setConnected] = useState(false);
  const [loading, setLoading] = useState(true);
  const [foreground, setForeground] = useState(AppState.currentState !== 'background');
  const [alarmRows, setAlarmRows] = useState<Notice[]>([]);
  const [muting, setMuting] = useState(false);
  const [logoutBusy, setLogoutBusy] = useState(false);
  const [pushState, setPushState] = useState<'checking' | 'registered' | 'denied' | 'unsupported' | 'error'>('checking');
  const [pushError, setPushError] = useState('');
  const registering = useRef(false);
  const prompted = useRef(false);
  const player = useAudioPlayer(require('../assets/alarm.wav'));
  const heard = useRef(new Set<number>());
  const inFlight = useRef(false);
  const alive = useRef(true);
  const soundRun = useRef(0);
  const alarmRef = useRef<Notice[]>([]);
  const logoutPending = useRef(false);

  function fail(e: unknown) {
    if (e instanceof ApiError && e.status === 401) { void signOut(); return; }
    if (e instanceof ApiError && e.status === 403) void verifyRole();
    if (alive.current) { setError(errorText(e)); setConnected(false); }
  }
  async function refresh() {
    if (inFlight.current || logoutPending.current) return;
    inFlight.current = true;
    try {
      const incidents = await api<Incident[]>('/api/incidents', session.token);
      const notices = tech ? await api<Notice[]>('/api/notifications', session.token) : [];
      if (!alive.current || logoutPending.current) return;
      setRows(incidents); setConnected(true); setError('');
      const active = new Set(incidents.filter(i => i.status === 'open').map(i => i.id));
      const pending = notices.filter(n => !n.seen && active.has(n.incident));
      const pendingIds = new Set(pending.map(n => n.id));
      const next = alarmRef.current.filter(n => pendingIds.has(n.id));
      for (const n of pending) {
        if (!heard.current.has(n.id)) { heard.current.add(n.id); next.push(n); }
      }
      alarmRef.current = next;
      setAlarmRows(next);
    } catch (e) { fail(e); } finally {
      inFlight.current = false;
      if (alive.current) setLoading(false);
    }
  }

  async function registerAlerts(ask = false) {
    if (!tech || registering.current || logoutPending.current) return;
    registering.current = true;
    setPushState('checking'); setPushError('');
    try {
      const status = await registerPushDevice(
        session.token, ask, () => alive.current && !logoutPending.current
      );
      if (alive.current && !logoutPending.current) setPushState(status);
    } catch (e) {
      if (alive.current && !logoutPending.current) {
        if (e instanceof ApiError && (e.status === 401 || e.status === 403)) fail(e);
        setPushState('error'); setPushError(errorText(e));
      }
    } finally { registering.current = false; }
  }

  useEffect(() => {
    alive.current = true;
    const sub = AppState.addEventListener('change', state => setForeground(state === 'active'));
    return () => { alive.current = false; sub.remove(); };
  }, []);
  useEffect(() => {
    if (!foreground) return;
    void refresh();
    const id = setInterval(() => { void refresh(); }, 5000);
    return () => clearInterval(id);
  }, [foreground]);
  useEffect(() => {
    if (!foreground || !tech) return;
    const shouldAsk = !prompted.current;
    prompted.current = true;
    void registerAlerts(shouldAsk);
  }, [foreground, tech]);

  useEffect(() => {
    if (Platform.OS === 'web' || !tech) return;
    const tokenListener = Notifications.addPushTokenListener(() => { void registerAlerts(false); });
    const messageListener = Notifications.addNotificationReceivedListener(() => { void refresh(); });
    let active = true;
    const handleResponse = (response: Notifications.NotificationResponse | null) => {
      if (!active || !response || logoutPending.current) return;
      const data = response.notification.request.content.data;
      const id = Number(data?.incidentId);
      if (data?.type === 'coldwatch_incident' && Number.isSafeInteger(id) && id > 0) {
        setView('incidents'); setSelected(id);
        void refresh();
      }
      void Notifications.clearLastNotificationResponseAsync().catch(() => {});
    };
    const responseListener = Notifications.addNotificationResponseReceivedListener(handleResponse);
    void Notifications.getLastNotificationResponseAsync().then(handleResponse).catch(() => {});
    return () => {
      active = false;
      tokenListener.remove(); messageListener.remove(); responseListener.remove();
    };
  }, [tech, session.token]);

  useEffect(() => {
    if (!tech || !foreground) return;
    let live = true;
    void activateKeepAwakeAsync('coldwatch').then(() => {
      if (!live) deactivateKeepAwake('coldwatch');
    }).catch(() => {});
    return () => { live = false; deactivateKeepAwake('coldwatch'); };
  }, [foreground, tech]);
  const shouldSound = tech && foreground && alarmRows.length > 0;
  useEffect(() => {
    const run = ++soundRun.current;
    if (shouldSound) {
      Vibration.vibrate(Platform.OS === 'android' ? [0, 500, 500] : 500, Platform.OS === 'android');
      void (async () => {
        try {
          await setAudioModeAsync({ playsInSilentMode: true, shouldPlayInBackground: false });
          if (soundRun.current !== run) return;
          player.loop = true;
          await player.seekTo(0);
          if (soundRun.current === run) player.play();
        } catch { /* The visual alert remains visible if audio is unavailable. */ }
      })();
    }
    return () => { soundRun.current++; Vibration.cancel(); try { player.pause(); } catch {} };
  }, [shouldSound, player]);

  useEffect(() => {
    if (view !== 'history' || !tech || !foreground) return;
    let live = true;
    api<Measurement[]>('/api/analytics?hours=' + hours, session.token)
      .then(data => { if (live) setReadings(data); })
      .catch(e => { if (live) fail(e); });
    return () => { live = false; };
  }, [view, hours, foreground]);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (selected !== null) { setSelected(null); return true; }
      if (view !== 'incidents') { setView('incidents'); return true; }
      return false;
    });
    return () => sub.remove();
  }, [selected, view]);

  async function silence() {
    if (muting) return;
    setMuting(true);
    const current = alarmRef.current;
    alarmRef.current = []; setAlarmRows([]);
    try {
      await Promise.all(current.map(n => api('/api/notifications/' + n.id + '/seen', session.token, {})));
    } catch (e) { fail(e); } finally { if (alive.current) setMuting(false); }
  }
  async function logout() {
    if (logoutPending.current) return;
    logoutPending.current = true; setLogoutBusy(true);
    try {
      await api('/api/logout', session.token, {});
      await signOut();
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) { await signOut(); return; }
      if (alive.current) {
        setError('Déconnexion impossible hors ligne. Réessayez pour arrêter les alertes sur le serveur.');
        logoutPending.current = false; setLogoutBusy(false);
      }
    }
  }

  const shown = rows.filter(i => filter === 'all' || i.status === filter);
  const counts = { open: rows.filter(i => i.status === 'open').length, acknowledged: rows.filter(i => i.status === 'acknowledged').length, resolved: rows.filter(i => i.status === 'resolved').length };
  return <View style={{ flex: 1 }}>
    <View style={s.header}>
      <View style={{ flex: 1 }}>
        <Text style={s.topBrand}>❄ Cold<Text style={{ color: colors.cyan }}>Watch</Text></Text>
        <Text style={s.muted}>{session.username} · {tech ? 'Technicien' : 'Administrateur (lecture seule)'}</Text>
      </View>
      <Pressable accessibilityRole="button" disabled={logoutBusy} onPress={logout}><Text style={s.link}>{logoutBusy ? '…' : 'Déconnexion'}</Text></Pressable>
    </View>
    {!!error && <Text style={[s.error, { marginHorizontal: 18 }]}>{error}</Text>}
    {tech && <View style={s.statusStrip}>
      <Text style={{ color: connected ? colors.green : colors.amber, fontWeight: '600' }}>● {connected ? 'Alertes actives' : 'Connexion en attente'}</Text>
      <Text style={s.small}>{pushState === 'registered' ? 'Appareil enregistré pour les notifications en arrière-plan' : pushState === 'checking' ? 'Configuration des notifications…' : pushState === 'denied' ? 'Notifications sonores non autorisées' : pushState === 'unsupported' ? 'Notifications système indisponibles sur cette plateforme' : 'Notifications système non configurées'}</Text>
      {!!pushError && <Text style={s.error}>{pushError}</Text>}
      {(pushState === 'denied' || pushState === 'error') && <View style={s.row}>
        <Button title="Réessayer" variant="secondary" onPress={() => { void registerAlerts(true); }} />
        {pushState === 'denied' && Platform.OS !== 'web' && <Button title="Réglages" variant="secondary" onPress={() => { void Linking.openSettings(); }} />}
      </View>}
    </View>}
    {tech && alarmRows.length > 0 && <View style={[s.card, s.alarm, { margin: 12 }]}>
      <Text style={s.error}>ALERTE · {alarmRows.length} incident(s) ouvert(s)</Text>
      <Text style={s.text}>Vérifiez la température et traitez l’incident.</Text>
      <View style={s.row}>
        <Button title="Voir l’incident" onPress={() => { setView('incidents'); setSelected(alarmRows[0].incident); }} />
        <Button title="Couper le son" variant="danger" disabled={muting} onPress={silence} />
      </View>
      <Text style={s.small}>Couper le son ne clôture pas l’incident.</Text>
    </View>}
    {selected !== null ? <IncidentDetail key={selected} id={selected} session={session} onBack={() => setSelected(null)} onChange={refresh} onError={fail} foreground={foreground} /> :
      <>
        {tech && <View style={[s.row, { paddingHorizontal: 18, paddingTop: 12 }]}>
          <Button title="Incidents" variant={view === 'incidents' ? 'primary' : 'secondary'} onPress={() => setView('incidents')} />
          <Button title="Historique" variant={view === 'history' ? 'primary' : 'secondary'} onPress={() => setView('history')} />
        </View>}
        {view === 'history' && tech ?
          <ScrollView contentContainerStyle={s.content}>
            <Text style={s.title}>Historique des mesures</Text>
            <View style={s.row}>{['1', '24', '168'].map(h => <Button key={h} title={h === '168' ? '7 jours' : h + ' h'} variant={hours === h ? 'primary' : 'secondary'} onPress={() => { setReadings([]); setHours(h); }} />)}</View>
            {readings.length === 0 ? <Text style={s.muted}>Aucune mesure disponible.</Text> :
              <>
                <View style={s.card}><Text style={s.label}>Dernière mesure sur la période</Text><Text style={s.metric}>{readings[readings.length - 1].temp} °C</Text><Text style={s.muted}>Humidité : {readings[readings.length - 1].hum}%</Text></View>
                {readings.slice(-100).reverse().map(r => <View key={r.id} style={s.card}><Text style={s.text}>{r.temp} °C · {r.hum}%</Text><Text style={s.small}>{date(r.created_at)}</Text></View>)}
              </>}
          </ScrollView> : <FlatList data={shown} keyExtractor={item => String(item.id)} contentContainerStyle={s.content}
            refreshControl={<RefreshControl refreshing={loading} onRefresh={() => { setLoading(true); void refresh(); }} tintColor={colors.cyan} />}
            ListHeaderComponent={<>
              <Text style={s.title}>Incidents</Text>
              <Text style={s.muted}>Les 100 incidents les plus récents · actualisation toutes les 5 s</Text>
              <View style={[s.row, { flexWrap: 'wrap', marginVertical: 10 }]}>
                {(['all', 'open', 'acknowledged', 'resolved'] as const).map(f =>
                  <Pressable key={f} accessibilityRole="button" accessibilityState={{ selected: filter === f }} style={[s.filter, filter === f && s.chosen]} onPress={() => setFilter(f)}>
                    <Text style={[s.small, filter === f && { color: colors.cyan }]}>{f === 'all' ? 'Tous' : labels[f] + ' (' + counts[f] + ')'}</Text>
                  </Pressable>)}
              </View>
            </>}
            ListEmptyComponent={loading ? <ActivityIndicator color={colors.cyan} /> : <Text style={s.muted}>{error ? 'Impossible de charger les incidents.' : 'Aucun incident.'}</Text>}
            renderItem={({ item }) => <Pressable accessibilityRole="button" onPress={() => setSelected(item.id)} style={({ pressed }) => [s.card, pressed && { opacity: .75 }]}>
              <View style={s.between}><Text style={s.small}>INCIDENT #{item.id}</Text><Badge status={item.status} /></View>
              <Text style={s.heading}>{item.title}</Text>
              <Text style={s.muted}>{date(item.created_at)}</Text>
              {item.measurement && <Text style={s.text}>{item.measurement.temp} °C   ·   {item.measurement.hum}%</Text>}
              <Text style={s.link}>Voir détails et commentaires →</Text>
            </Pressable>} />}
      </>}
  </View>;
}

function IncidentDetail({ id, session, onBack, onChange, onError, foreground }: {
  id: number; session: Session; onBack: () => void; onChange: () => void; onError: (e: unknown) => void; foreground: boolean;
}) {
  const [detail, setDetail] = useState<Detail | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const version = useRef(0);
  const alive = useRef(true);
  const tech = session.role === 'technician';
  useEffect(() => { alive.current = true; return () => { alive.current = false; version.current++; }; }, []);
  useEffect(() => {
    if (!foreground || busy) return;
    let live = true;
    let pending = false;
    const load = async () => {
      if (pending) return;
      pending = true;
      const v = ++version.current;
      try {
        const result = await api<Detail>('/api/incidents/' + id, session.token);
        if (live && v === version.current) setDetail(result);
      } catch (e) {
        if (live && v === version.current) { setError(errorText(e)); onError(e); }
      } finally { pending = false; }
    };
    void load();
    const timer = setInterval(load, 5000);
    return () => { live = false; clearInterval(timer); };
  }, [id, busy, foreground]);

  async function act(action: Action) {
    if (busy || !tech) return;
    if (action !== 'resolve' && !message.trim()) { setError('Veuillez saisir un message.'); return; }
    setBusy(true); setError(''); setConfirmClose(false); version.current++;
    try {
      const result = await api<Detail>('/api/incidents/' + id + '/action', session.token, { action, text: message.trim() });
      if (!alive.current) return;
      setDetail(result); if (action !== 'resolve') setMessage(''); onChange();
    } catch (e) { if (alive.current) { setError(errorText(e)); if (e instanceof ApiError && e.status === 401) onError(e); } }
    finally { if (alive.current) setBusy(false); }
  }
  return <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
    <ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
      <Pressable onPress={onBack} accessibilityRole="button"><Text style={s.link}>‹ Retour aux incidents</Text></Pressable>
      {!!error && <Text accessibilityRole="alert" style={s.error}>{error}</Text>}
      {!detail ? <ActivityIndicator color={colors.cyan} /> : <>
        <View style={s.card}>
          <View style={s.between}><Text style={s.small}>INCIDENT #{id}</Text><Badge status={detail.status} /></View>
          <Text style={s.title}>{detail.title}</Text>
          <Text style={s.muted}>{date(detail.created_at)}</Text>
          {detail.measurement && <><Text style={s.metric}>{detail.measurement.temp} °C</Text><Text style={s.muted}>Humidité : {detail.measurement.hum}%</Text></>}
          {detail.acknowledged_at && <Text style={s.small}>Acquitté : {detail.acknowledged_by || '—'} · {date(detail.acknowledged_at)}</Text>}
          {detail.resolved_at && <Text style={s.small}>Clôturé : {detail.resolved_by || '—'} · {date(detail.resolved_at)}</Text>}
        </View>
        {tech && <View style={s.card}>
          <Text style={s.heading}>Intervention</Text>
          <TextInput accessibilityLabel="Message d’intervention" placeholder="Observation ou action effectuée…" placeholderTextColor={colors.muted}
            style={[s.input, { minHeight: 100 }]} multiline textAlignVertical="top" maxLength={2000} value={message}
            onChangeText={setMessage} editable={!busy} />
          {detail.status === 'open' && <Button title="Acquitter avec le message" onPress={() => act('acknowledge')} disabled={busy || !message.trim()} />}
          <Button title="Publier le commentaire" variant="secondary" onPress={() => act('comment')} disabled={busy || !message.trim()} />
          {detail.status !== 'resolved' && (confirmClose ?
            <><Text style={s.muted}>Confirmer la clôture de cet incident ?</Text><Button title="Confirmer la clôture" variant="danger" onPress={() => act('resolve')} disabled={busy} /><Button title="Annuler" variant="secondary" onPress={() => setConfirmClose(false)} /></> :
            <Button title="Clôturer l’incident" variant="danger" onPress={() => setConfirmClose(true)} disabled={busy} />)}
        </View>}
        <Text style={s.heading}>Commentaires des techniciens</Text>
        {!detail.comments.length && <Text style={s.muted}>Aucun commentaire.</Text>}
        {detail.comments.map(c => <View key={c.id} style={s.card}>
          <Text style={s.text}>{c.username}</Text><Text style={s.small}>{date(c.created_at)}</Text><Text style={s.text}>{c.text}</Text>
        </View>)}
        <Text style={s.heading}>Journal des actions</Text>
        {!detail.events.length && <Text style={s.muted}>Aucune action.</Text>}
        {detail.events.map(e => <View key={e.id} style={s.card}>
          <Text style={s.text}>{events[e.action] || e.action}</Text><Text style={s.small}>{e.username || 'Système'} · {date(e.created_at)}</Text>
          {!!e.detail && <Text style={s.muted}>{e.detail}</Text>}
        </View>)}
      </>}
    </ScrollView>
  </KeyboardAvoidingView>;
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bg },
  login: { flexGrow: 1, justifyContent: 'center', padding: 24, gap: 6 },
  logo: { backgroundColor: '#142b3d', borderRadius: 20, width: 65, height: 65, alignItems: 'center', justifyContent: 'center', marginBottom: 10 },
  brand: { color: colors.text, fontSize: 38, fontWeight: '900', letterSpacing: -1.2 },
  topBrand: { color: colors.text, fontSize: 23, fontWeight: '800', letterSpacing: -.5 },
  title: { color: colors.text, fontSize: 25, fontWeight: '800' },
  heading: { color: colors.text, fontSize: 18, fontWeight: '700' },
  subtitle: { color: colors.muted, fontSize: 16 },
  label: { color: colors.muted, fontSize: 13, fontWeight: '600' },
  input: { color: colors.text, backgroundColor: colors.bg, borderColor: colors.edge, borderWidth: 1, padding: 14, borderRadius: 10, fontSize: 16 },
  card: { backgroundColor: colors.card, borderColor: colors.edge, borderWidth: 1, borderRadius: 15, padding: 16, gap: 9, marginBottom: 8 },
  text: { color: colors.text, fontSize: 15, lineHeight: 22 },
  muted: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  small: { color: colors.muted, fontSize: 12, lineHeight: 18 },
  error: { color: colors.red, fontWeight: '600', lineHeight: 20 },
  button: { backgroundColor: colors.cyan, borderRadius: 10, paddingVertical: 13, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center' },
  buttonText: { color: '#092434', fontSize: 14, fontWeight: '800' },
  secondary: { backgroundColor: '#22364a', borderColor: colors.edge, borderWidth: 1 },
  danger: { backgroundColor: '#85323e' },
  header: { paddingHorizontal: 18, paddingVertical: 15, flexDirection: 'row', alignItems: 'center', gap: 12, borderBottomColor: colors.edge, borderBottomWidth: 1 },
  statusStrip: { paddingHorizontal: 18, paddingVertical: 10, backgroundColor: '#122337', gap: 3 },
  content: { padding: 18, paddingBottom: 36, gap: 10 },
  row: { flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 },
  link: { color: colors.cyan, paddingVertical: 9, fontWeight: '700' },
  badge: { borderWidth: 1, borderRadius: 20, paddingVertical: 4, paddingHorizontal: 9 },
  filter: { paddingHorizontal: 11, paddingVertical: 8, borderRadius: 20, backgroundColor: colors.card, borderColor: colors.edge, borderWidth: 1 },
  chosen: { borderColor: colors.cyan },
  metric: { color: colors.text, fontSize: 34, fontWeight: '800' },
  alarm: { borderColor: colors.red, backgroundColor: '#3b2330' },
});
