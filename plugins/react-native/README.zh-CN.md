# React Native 代码片段

[English](README.md) · 简体中文

Winc 的 React Native 代码片段插件。为 `.js`、`.ts`、`.tsx` 文件补充 React Native 专用片段，配合 Winc 内置的语法高亮和 TypeScript 语言服务器使用。

## 功能

- React Native 函数组件和页面模板
- 常用组件：`View`、`Text`、`Image`、`Pressable`、`FlatList`、`TextInput`、`ScrollView`、`SafeAreaView`、`Modal`、`ActivityIndicator`、`KeyboardAvoidingView`、`RefreshControl`、`StatusBar`
- `StyleSheet`、`Platform.select`、`Alert`、`Linking`
- Hooks：`useWindowDimensions`、`useColorScheme`
- 不启动后台进程、不替换语言服务器、不访问网络、不写文件

## 使用前提

- Winc `0.3.1030` 或更高版本
- TSX/JSX 语法高亮和 React Native API 提示由 Winc 内置的 JavaScript/TypeScript 支持提供；项目需安装 `react-native` 和 `@types/react` 类型

## 安装

1. 打开 **设置 → 插件 → 获取插件**，安装 **React Native 代码片段**（`shuigouxioayu.react-native`）
2. 启用插件
3. 在 `.js`、`.ts`、`.tsx` 文件中输入片段前缀并选择补全

## 代码片段

| 前缀 | 说明 |
| --- | --- |
| `rnimp` | 导入常用 React Native 组件 |
| `rnfc` | 带 `StyleSheet` 的 React Native 函数组件 |
| `rnscreen` | 带 `SafeAreaView` 和 `ScrollView` 的页面 |
| `rnview`、`rntext`、`rnimage`、`rnpressable` | 常用 JSX 组件 |
| `rnflatlist`、`rninput`、`rnscroll`、`rnsafearea` | 列表、输入框和布局组件 |
| `rnmodal`、`rnloading`、`rnkeyboard`、`rnrefresh`、`rnstatusbar` | 弹窗、加载、键盘和状态栏组件 |
| `rnstyle`、`rnplatform` | `StyleSheet.create` 和 `Platform.select` |
| `rnalert`、`rnlink` | `Alert.alert` 和 `Linking.openURL` |
| `rnusedimensions`、`rncolorscheme` | 常用 React Native Hooks |

## 许可证

MIT，见 [LICENSE](LICENSE)。
