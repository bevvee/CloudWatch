import { Link } from "expo-router";

import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  Pressable,
  ScrollView,
  Vibration,
  Platform,
  Alert,
  StyleSheet,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useAudioPlayer, setAudioModeAsync } from 'expo-audio';
import {
  activateKeepAwakeAsync,
  deactivateKeepAwake,
} from 'expo-keep-awake';
import { defaults, Settings } from '../src/config';

type Reading = {
  temp?: number;
  hum?: number;
  message?: string;
  id?: string;
};

const STORAGE_KEY = 'coldwatch-ntfy-settings';

export default function Home() {
  const [settings, setSettings] = useState<Settings>(defaults);
  const [active, setActive] = useState(false);
  const [connected, setConnected] = useState(false);
  const [reading, setReading] = useState<Reading>({});
  const [alarm, setAlarm] = useState(false);
  const [log, setLog] = useState<string[]>([]);

  const player = useAudioPlayer(
    require('../assets/alarm.wav')
  );

  const reader = useRef<
    ReadableStreamDefaultReader<Uint8Array> | null
  >(null);

  const cancel = useRef(false);
  const activeRef = useRef(false);
  const lastId = useRef('');
  const session = useRef(0);

  const note = (message: string) => {
    setLog((old) => [
      `${new Date().toLocaleTimeString()} ${message}`,
      ...old,
    ].slice(0, 12));
  };

  // ==========================
  // STOP ALARM
  // ==========================
  const stopAlarm = async () => {
    setAlarm(false);
    Vibration.cancel();

    try {
      player.pause();
      await player.seekTo(0);
    } catch (error) {
      console.log('Stop audio error:', error);
    }
  };

  // ==========================
  // TRIGGER ALARM
  // ==========================
  const trigger = async (data: Reading) => {
    setReading(data);
    setAlarm(true);

    Vibration.vibrate(
      Platform.OS === 'android'
        ? [0, 700, 350, 700]
        : [0, 700],
      Platform.OS === 'android'
    );

    try {
      await setAudioModeAsync({
        playsInSilentMode: true,
        shouldPlayInBackground: false,
      });

      player.loop = true;
      player.volume = 1;

      await player.seekTo(0);
      player.play();

      note('Alarm activated');
    } catch (error) {
      note('Audio error: ' + String(error));
    }
  };

  // ==========================
  // STOP MONITORING
  // ==========================
  const stop = async () => {
    cancel.current = true;
    session.current += 1;
    activeRef.current = false;

    setActive(false);
    setConnected(false);

    try {
      await reader.current?.cancel();
    } catch (error) {
      console.log('Reader cancel:', error);
    }

    reader.current = null;

    await stopAlarm();
    deactivateKeepAwake();

    note('Monitoring stopped');
  };

  // ==========================
  // START MONITORING
  // ==========================
  const start = async () => {
    if (activeRef.current) return;

    const server = settings.server.trim();
    const topic = settings.topic.trim();

    if (
      !server.startsWith('https://') &&
      !server.startsWith('http://')
    ) {
      Alert.alert(
        'Invalid URL',
        'Use https://server'
      );
      return;
    }

    if (!topic) {
      Alert.alert(
        'Topic required',
        'Please enter an ntfy topic'
      );
      return;
    }

    cancel.current = false;
    activeRef.current = true;

    const currentSession = ++session.current;

    setActive(true);
    setConnected(false);

    try {
      await AsyncStorage.setItem(
        STORAGE_KEY,
        JSON.stringify(settings)
      );

      await activateKeepAwakeAsync();

      const url =
        `${server.replace(/\/$/, '')}/` +
        `${encodeURIComponent(topic)}/sse`;

      const headers: Record<string, string> = {
        Accept: 'text/event-stream',
      };

      if (settings.token.trim()) {
        headers.Authorization =
          'Bearer ' + settings.token.trim();
      }

      note('Connecting to ntfy...');

      const response = await fetch(url, {
        method: 'GET',
        headers,
      });

      if (!response.ok || !response.body) {
        throw new Error(
          'HTTP ' + response.status +
          ' (stream unavailable)'
        );
      }

      if (
        cancel.current ||
        currentSession !== session.current
      ) {
        return;
      }

      setConnected(true);
      note('Connected to ntfy stream');

      const streamReader = response.body.getReader();
      reader.current = streamReader;

      const decoder = new TextDecoder();
      let buffer = '';

      // ==========================
      // LISTEN TO SSE STREAM
      // ==========================
      while (
        !cancel.current &&
        currentSession === session.current
      ) {
        const chunk = await streamReader.read();

        if (chunk.done) {
          break;
        }

        buffer += decoder.decode(
          chunk.value,
          { stream: true }
        );

        // Normalize CRLF to LF
        buffer = buffer.replace(/\r\n/g, '\n');

        let split = buffer.indexOf('\n\n');

        while (split >= 0) {
          const block = buffer.slice(0, split);
          buffer = buffer.slice(split + 2);

          const lines = block.split('\n');

          for (const line of lines) {
            if (!line.startsWith('data:')) {
              continue;
            }

            try {
              const evt = JSON.parse(
                line.slice(5).trimStart()
              );

              if (evt.event !== 'message') {
                continue;
              }

              if (evt.id === lastId.current) {
                continue;
              }

              lastId.current = evt.id;

              let payload: Reading = {
                message:
                  evt.message ||
                  evt.title ||
                  'Critical ColdWatch alert',
                id: evt.id,
              };

              // Try to parse JSON sensor data
              try {
                const parsed = JSON.parse(
                  evt.message || '{}'
                );

                if (
                  parsed &&
                  typeof parsed === 'object' &&
                  !Array.isArray(parsed)
                ) {
                  payload = {
                    ...payload,
                    ...parsed,
                  };
                }
              } catch {
                // Normal text notification
              }

              note('Alert received');

              if (
                !cancel.current &&
                currentSession === session.current
              ) {
                await trigger(payload);
              }
            } catch (error) {
              note(
                'Invalid event: ' + String(error)
              );
            }
          }

          split = buffer.indexOf('\n\n');
        }
      }
    } catch (error) {
      if (
        !cancel.current &&
        currentSession === session.current
      ) {
        note(
          'Connection error: ' + String(error)
        );
      }
    } finally {
      if (currentSession === session.current) {
        setConnected(false);
        setActive(false);
        activeRef.current = false;
        reader.current = null;
        deactivateKeepAwake();

        note('Disconnected');
      }
    }
  };

  // ==========================
  // LOAD SAVED SETTINGS
  // ==========================
  useEffect(() => {
    AsyncStorage.getItem(STORAGE_KEY)
      .then((value) => {
        if (value) {
          setSettings({
            ...defaults,
            ...JSON.parse(value),
          });
        }
      })
      .catch(console.error);

    return () => {
      cancel.current = true;
      session.current += 1;

      reader.current?.cancel().catch(() => {});

      Vibration.cancel();
      player.pause();
      deactivateKeepAwake();
    };
  }, []);

  // ==========================
  // INPUT COMPONENT
  // ==========================
  const field = (
    label: keyof Settings,
    placeholder: string,
    secure = false
  ) => (
    <View style={{ marginBottom: 12 }}>
      <Text style={styles.label}>
        {label.toUpperCase()}
      </Text>

      <TextInput
        style={styles.input}
        placeholder={placeholder}
        placeholderTextColor="#64748b"
        value={settings[label]}
        secureTextEntry={secure}
        autoCapitalize="none"
        autoCorrect={false}
        onChangeText={(value) =>
          setSettings((previous) => ({
            ...previous,
            [label]: value,
          }))
        }
      />
    </View>
  );

  // ==========================
  // USER INTERFACE
  // ==========================
  return (
    <ScrollView
      style={styles.page}
      contentContainerStyle={{
        padding: 20,
        paddingBottom: 55,
      }}
    >
      <Text style={styles.brand}>
        ❄ ColdWatch
      </Text>

      <Text style={styles.sub}>
        Free self-hosted alert monitor • No Firebase SDK
      </Text>
      <Link href="/incidents" style={{color:"#67e8f9",marginBottom:16}}>Open monitoring and incidents →</Link>

      {/* CONNECTION STATUS */}
      <View style={styles.card}>
        <Text style={styles.label}>
          CONNECTION
        </Text>

        <Text
          style={{
            color: connected
              ? '#34d399'
              : '#fbbf24',
            fontSize: 18,
            fontWeight: '700',
          }}
        >
          {connected
            ? '● Listening for alerts'
            : active
              ? '◌ Connecting'
              : '○ Disconnected'}
        </Text>

        <Text style={styles.muted}>
          Keep this app open while monitoring.
          Background delivery is not supported.
        </Text>
      </View>

      {/* CRITICAL ALARM */}
      {alarm && (
        <View
          style={[
            styles.card,
            {
              borderColor: '#ef4444',
              backgroundColor: '#451a24',
            },
          ]}
        >
          <Text
            style={{
              fontSize: 42,
              textAlign: 'center',
            }}
          >
            🚨
          </Text>

          <Text style={styles.alert}>
            CRITICAL ALARM
          </Text>

          <Text style={styles.white}>
            {reading.message ||
              'Temperature alert'}
          </Text>

          <Text style={styles.metric}>
            {reading.temp == null
              ? ''
              : reading.temp + ' °C'}
          </Text>

          <Text style={styles.white}>
            {reading.hum == null
              ? ''
              : 'Humidity: ' +
                reading.hum +
                '%'}
          </Text>

          <Pressable
            style={styles.red}
            onPress={stopAlarm}
          >
            <Text style={styles.buttonText}>
              STOP ALARM
            </Text>
          </Pressable>
        </View>
      )}

      {/* SERVER SETTINGS */}
      <View style={styles.card}>
        <Text style={styles.heading}>
          Server settings
        </Text>

        {field(
          'server',
          'https://ntfy.sh'
        )}

        {field(
          'topic',
          'your-private-topic'
        )}

        {field(
          'token',
          'Optional bearer token',
          true
        )}

        <Pressable
          style={
            active
              ? styles.red
              : styles.green
          }
          onPress={active ? stop : start}
        >
          <Text style={styles.buttonText}>
            {active
              ? 'STOP MONITORING'
              : 'START MONITORING'}
          </Text>
        </Pressable>

        <Pressable
          style={styles.secondary}
          onPress={() =>
            trigger({
              temp: 12.5,
              hum: 80,
              message:
                'Test temperature above threshold',
            })
          }
        >
          <Text style={styles.white}>
            TEST ALARM
          </Text>
        </Pressable>
      </View>

      {/* RECENT ACTIVITY */}
      <View style={styles.card}>
        <Text style={styles.heading}>
          Recent activity
        </Text>

        {log.length > 0 ? (
          log.map((value, index) => (
            <Text
              key={index}
              style={styles.muted}
            >
              {value}
            </Text>
          ))
        ) : (
          <Text style={styles.muted}>
            No events yet
          </Text>
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: {
    flex: 1,
    backgroundColor: '#0b1220',
  },
  brand: {
    color: '#f8fafc',
    fontSize: 32,
    fontWeight: '900',
  },
  sub: {
    color: '#94a3b8',
    marginBottom: 18,
    marginTop: 4,
  },
  card: {
    padding: 18,
    borderWidth: 1,
    borderColor: '#334155',
    backgroundColor: '#172033',
    borderRadius: 16,
    marginBottom: 15,
    gap: 8,
  },
  heading: {
    fontSize: 20,
    fontWeight: '800',
    color: '#fff',
    marginBottom: 6,
  },
  label: {
    color: '#94a3b8',
    fontSize: 11,
    fontWeight: '700',
  },
  input: {
    backgroundColor: '#0b1220',
    borderRadius: 9,
    color: '#fff',
    padding: 13,
    borderWidth: 1,
    borderColor: '#334155',
  },
  white: {
    color: '#fff',
    textAlign: 'center',
    fontSize: 16,
  },
  muted: {
    color: '#94a3b8',
    lineHeight: 21,
  },
  alert: {
    color: '#fca5a5',
    fontWeight: '900',
    fontSize: 24,
    textAlign: 'center',
  },
  metric: {
    color: '#fff',
    fontWeight: '900',
    fontSize: 48,
    textAlign: 'center',
  },
  green: {
    backgroundColor: '#059669',
    padding: 15,
    borderRadius: 10,
    alignItems: 'center',
    marginTop: 8,
  },
  red: {
    backgroundColor: '#dc2626',
    padding: 15,
    borderRadius: 10,
    alignItems: 'center',
    marginTop: 8,
  },
  secondary: {
    borderColor: '#475569',
    borderWidth: 1,
    padding: 13,
    borderRadius: 10,
    alignItems: 'center',
    marginTop: 4,
  },
  buttonText: {
    color: '#fff',
    fontWeight: '800',
    fontSize: 15,
  },
});
