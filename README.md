# Profile IP

Windows 版 Chrome 扩展，为每个个人资料的普通窗口单独配置带用户名和密码的 SOCKS5 代理。支持本机 Clash HTTP 前置、手动检测出口和恢复原网络。

## 安装

1. 下载并解压源码，保留整个目录。在 Windows 10 或 11 上运行 `Install.cmd`，为当前用户编译和注册本地转接程序。
2. 在目标 Chrome 个人资料打开 chrome://extensions，开启开发者模式，点击「加载已解压的扩展程序」，选中 extension 目录。
3. 填写代理，点击「保存并开启」，再检测出口 IP。代理服务需自行准备。

账号密码由 Windows DPAPI 加密保存。普通 SOCKS5 密码认证本身不加密传输，请在可信网络上使用。手动检测会访问 Cloudflare。关闭或移除扩展后会恢复原网络。

详见 [使用说明](使用说明.txt)，包括权限、卸载与测试步骤。
