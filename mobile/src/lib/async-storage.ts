/**
 * The app's durable storage: AsyncStorage, on the phone only.
 * No cloud, no account, no network. This is the one file that
 * imports the native storage library — the store and the tests never
 * do, so they stay runnable in plain Node with an in-memory adapter.
 */

import AsyncStorage from "@react-native-async-storage/async-storage";
import type { VaultStorage } from "./types";

export const appStorage: VaultStorage = {
  async getItem(key: string): Promise<string | null> {
    return AsyncStorage.getItem(key);
  },
  async setItem(key: string, value: string): Promise<void> {
    await AsyncStorage.setItem(key, value);
  },
  async removeItem(key: string): Promise<void> {
    await AsyncStorage.removeItem(key);
  },
};
