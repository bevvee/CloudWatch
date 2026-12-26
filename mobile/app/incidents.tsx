// Preserve the old route without allowing a second, insecure login flow.
import { Redirect } from 'expo-router';
export default function LegacyIncidents() { return <Redirect href="/" />; }
