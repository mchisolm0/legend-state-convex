import { useValue } from '@legendapp/state/react'
import type { ConnectionState } from 'convex/browser'
import { randomUUID } from 'expo-crypto'
import { StatusBar } from 'expo-status-bar'
import { useEffect, useState } from 'react'
import { FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native'
import { api } from './convex/_generated/api'
import { client, items$, itemsSync$ } from './src/basic/store'

// Changes saved on the phone that the server hasn't confirmed. Polled, because
// Legend's `getPendingChanges()` isn't observable.
function usePendingCount() {
  const [count, setCount] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => setCount(Object.keys(itemsSync$.getPendingChanges() ?? {}).length), 250)
    return () => clearInterval(timer)
  }, [])
  return count
}

function useConnection() {
  const [state, setState] = useState<ConnectionState>(client.connectionState())
  useEffect(() => {
    const unsubscribe = client.subscribeToConnectionState(setState)
    // The socket may have connected between the first render and this effect.
    setState(client.connectionState())
    return unsubscribe
  }, [])
  return state.isWebSocketConnected
}

// Rows on the server, read straight from Convex, so you can compare them with the list.
function useServerCount() {
  const [count, setCount] = useState<number>()
  useEffect(() => client.onUpdate(api.testing.allRows, {}, (rows) => setCount(rows.filter((r) => !r.deleted).length)), [])
  return count
}

export default function App() {
  const items = useValue(() => Object.values(items$.get() ?? {}).sort((a, b) => a.name.localeCompare(b.name)))
  const pending = usePendingCount()
  const online = useConnection()
  const serverCount = useServerCount()
  const [name, setName] = useState('')

  const add = () => {
    if (!name.trim()) return
    const id = randomUUID()
    items$[id].set({ id, name: name.trim(), quantity: 1 } as (typeof items)[number])
    setName('')
  }

  return (
    <View style={styles.screen}>
      <StatusBar style="light" />
      <Text style={styles.status} testID="status">
        <Text style={{ color: online ? '#4ade80' : '#f87171' }}>{online ? 'online' : 'offline'}</Text>
        {`  ${pending} pending  ${items.length} on phone  ${serverCount ?? '?'} on server`}
      </Text>
      <View style={styles.row}>
        <TextInput
          style={styles.input}
          value={name}
          onChangeText={setName}
          onSubmitEditing={add}
          placeholder="New deck"
          placeholderTextColor="#666"
          testID="name-input"
        />
        <Pressable style={styles.button} onPress={add} testID="add">
          <Text style={styles.buttonText}>Add</Text>
        </Pressable>
      </View>
      <FlatList
        data={items}
        keyExtractor={(item) => item.id}
        renderItem={({ item }) => (
          <View style={styles.row}>
            <Text style={styles.name}>{item.name}</Text>
            <Pressable style={styles.button} onPress={() => items$[item.id].quantity.set((q) => q - 1)}>
              <Text style={styles.buttonText}>−</Text>
            </Pressable>
            <Text style={styles.quantity}>{item.quantity}</Text>
            <Pressable style={styles.button} onPress={() => items$[item.id].quantity.set((q) => q + 1)}>
              <Text style={styles.buttonText}>+</Text>
            </Pressable>
            <Pressable style={styles.button} onPress={() => items$[item.id].delete()}>
              <Text style={styles.buttonText}>Delete</Text>
            </Pressable>
          </View>
        )}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#0b0b0c', paddingTop: 64, paddingHorizontal: 16 },
  status: { color: '#d4d4d8', fontFamily: 'monospace', fontSize: 13, marginBottom: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6 },
  input: { flex: 1, color: '#fafafa', borderBottomColor: '#3f3f46', borderBottomWidth: 1, paddingVertical: 6 },
  name: { flex: 1, color: '#fafafa', fontSize: 16 },
  quantity: { color: '#fafafa', fontSize: 16, minWidth: 24, textAlign: 'center', fontVariant: ['tabular-nums'] },
  button: { paddingHorizontal: 10, paddingVertical: 6 },
  buttonText: { color: '#93c5fd', fontSize: 16 },
})
