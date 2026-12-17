// Getting there and home: Walk, Ride (Uber) and Train/bus buttons for a place. Each opens Google Maps or Uber with the
// place filled in. Nothing about where you are is sent from Cruzy: the maps or Uber app works out your start itself.
// at is [lat, lng] when the place is on the map; otherwise the name is searched.
import { ask } from './Ask';
import React from 'react';
import { Linking, Platform, StyleSheet, View } from 'react-native';
import { sendMessage } from './api';
import { Button } from './Parts';

function dest(name: string, at?: [number, number] | null): string {
  return at ? at[0] + ',' + at[1] : encodeURIComponent(name + ', Australia');
}
export function walkUrl(name: string, at?: [number, number] | null) {
  return 'https://www.google.com/maps/dir/?api=1&travelmode=walking&destination=' + dest(name, at);
}
// Public transport directions show the next services, which covers the last train home late at night.
export function transitUrl(name: string, at?: [number, number] | null) {
  return 'https://www.google.com/maps/dir/?api=1&travelmode=transit&destination=' + dest(name, at);
}
// On Android a google.com link opened two things on phones with Maps Go (a blank Maps Go tab and the Maps app, Sarah
// 2026-12-15), so there Walk goes straight to the Google Maps app with walking directions (google.navigation: only the
// Maps app answers it), and Train/bus opens the route in the Maps app (transitInMaps below); without that, the place (geo:).
// Phones without the Maps app fall back to the web link.
function appUrl(mode: 'walk' | 'transit', name: string, at?: [number, number] | null): string | null {
  if (Platform.OS !== 'android') return null;
  if (mode === 'walk') return 'google.navigation:q=' + dest(name, at) + '&mode=w';
  return at ? 'geo:' + at[0] + ',' + at[1] + '?q=' + at[0] + ',' + at[1] + '(' + encodeURIComponent(name) + ')' : 'geo:0,0?q=' + dest(name, at);
}
// Train/bus on Android (Sarah, 2026-12-17: "we like the route"): hand the transit directions link to the Google Maps app
// itself, so it opens straight on the train and bus route and Maps Go never sees it. That needs expo-intent-launcher,
// which is only in the app from 1.4.1 on; older apps keep opening the place (geo:) as before.
async function transitInMaps(name: string, at?: [number, number] | null): Promise<boolean> {
  if (Platform.OS !== 'android') return false;
  try {
    const IL = require('expo-intent-launcher');
    await IL.startActivityAsync('android.intent.action.VIEW', { data: transitUrl(name, at), packageName: 'com.google.android.apps.maps' });
    return true;
  } catch (e) { return false; }
}
export async function openDirections(mode: 'walk' | 'transit', name: string, at?: [number, number] | null): Promise<unknown> {
  if (mode === 'transit' && await transitInMaps(name, at)) return true;
  const web = mode === 'walk' ? walkUrl(name, at) : transitUrl(name, at);
  const app = appUrl(mode, name, at);
  return app ? Linking.openURL(app).catch(() => Linking.openURL(web)) : Linking.openURL(web);
}
export function rideUrl(name: string, at?: [number, number] | null) {
  const nick = '&dropoff[nickname]=' + encodeURIComponent(name);
  return at
    ? 'https://m.uber.com/ul/?action=setPickup&pickup=my_location&dropoff[latitude]=' + at[0] + '&dropoff[longitude]=' + at[1] + nick
    : 'https://m.uber.com/ul/?action=setPickup&pickup=my_location&dropoff[formatted_address]=' + encodeURIComponent(name + ', Australia') + nick;
}

// Ride books for you. In a sesh, "Order for the group" fits the group: up to 4 is one normal ride; 5 or 6 suggests an
// UberXL (picked in the Uber app: Uber's links can't choose the ride type without Uber's own developer key) or two
// rides; 7 or more needs two rides.
// "Split into 2 rides" opens Uber for you and asks the sesh chat for someone to book the second one.
export default function GettingThere({ name, at, onFail, sesh }: {
  name: string; at?: [number, number] | null; onFail?: (m: string) => void; sesh?: { id: string; members: unknown[] } | null;
}) {
  const open = (url: string) => Linking.openURL(url).catch(() => onFail && onFail("Couldn't open that."));
  const people = sesh ? sesh.members.length : 0;
  const split = () => {
    open(rideUrl(name, at));
    if (sesh) sendMessage(sesh.id, '🚗 Splitting into 2 rides to ' + name + '. Can someone book the second one?').catch(() => onFail && onFail("Couldn't ask the catch-up chat."));
  };
  // Ride is a normal ride for you. In a sesh of 2 or more, "Order for the group" is the second choice, sized to the sesh.
  const group = () => {
    if (people <= 4) { open(rideUrl(name, at)); return; }
    const opts: { text: string; onPress?: () => void; style?: 'cancel' }[] = people <= 6
      ? [{ text: 'UberXL (pick XL in Uber)', onPress: () => open(rideUrl(name, at)) }, { text: 'Split into 2 rides', onPress: split }]
      : [{ text: 'Split into 2 rides', onPress: split }];
    ask(people + ' of you', people <= 6 ? 'Too many for one normal ride. Book an UberXL (seats 6), or split into 2 rides.'
      : 'Too many for one car, even an XL (seats 6). Split into 2 rides.', opts.concat([{ text: 'Cancel', style: 'cancel' }]));
  };
  const ride = () => {
    if (people < 2) { open(rideUrl(name, at)); return; }
    ask('Ride to ' + name, undefined, [
      { text: 'Just me', onPress: () => open(rideUrl(name, at)) },
      { text: 'Order for the group (' + people + ')', onPress: group },
      { text: 'Cancel', style: 'cancel' }
    ]);
  };
  return (
    <View style={styles.row}>
      <View style={styles.cell}><Button ghost small icon="map" label="Walk" onPress={() => openDirections('walk', name, at).catch(() => onFail && onFail("Couldn't open that."))} testID="go-walk" /></View>
      <View style={styles.cell}><Button ghost small label="Ride" onPress={ride} testID="go-ride" /></View>
      <View style={styles.cell}><Button ghost small label="Train/bus" onPress={() => openDirections('transit', name, at).catch(() => onFail && onFail("Couldn't open that."))} testID="go-transit" /></View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 8 },
  cell: { flex: 1, minWidth: 0 }
});
