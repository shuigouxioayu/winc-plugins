# React Native Snippets

English · [简体中文](README.zh-CN.md)

Winc snippet plugin for React Native. It adds React Native-specific snippets for JavaScript, TypeScript and TSX files and works alongside Winc's built-in syntax highlighting and TypeScript language server.

## Features

- React Native component and screen templates
- Common components: `View`, `Text`, `Image`, `Pressable`, `FlatList`, `TextInput`, `ScrollView`, `SafeAreaView`, `Modal`, `ActivityIndicator`, `KeyboardAvoidingView`, `RefreshControl`, `StatusBar`
- StyleSheet, `Platform.select`, `Alert`, `Linking`
- Hooks: `useWindowDimensions`, `useColorScheme`
- No runtime process, no language server replacement, no network access, no file writes

## Requirements

- Winc `0.3.1030` or later
- For TSX/JSX syntax highlighting and React Native API completion, use Winc's built-in JavaScript/TypeScript support and install the project's React Native types (`react-native` and `@types/react`)

## Install

1. Open **Settings → Plugins → Get Plugins** and install **React Native Snippets** (`shuigouxioayu.react-native`)
2. Enable the plugin
3. Type a snippet prefix in a `.js`, `.ts` or `.tsx` file and accept the completion

## Snippets

| Prefix | Description |
| --- | --- |
| `rnimp` | Import common React Native components |
| `rnfc` | React Native function component with `StyleSheet` |
| `rnscreen` | Screen with `SafeAreaView` and `ScrollView` |
| `rnview`, `rntext`, `rnimage`, `rnpressable` | Common JSX elements |
| `rnflatlist`, `rninput`, `rnscroll`, `rnsafearea` | List, input and layout components |
| `rnmodal`, `rnloading`, `rnkeyboard`, `rnrefresh`, `rnstatusbar` | Modal, loading, keyboard and status components |
| `rnstyle`, `rnplatform` | `StyleSheet.create` and `Platform.select` |
| `rnalert`, `rnlink` | `Alert.alert` and `Linking.openURL` |
| `rnusedimensions`, `rncolorscheme` | Common React Native hooks |

## License

MIT. See [LICENSE](LICENSE).
