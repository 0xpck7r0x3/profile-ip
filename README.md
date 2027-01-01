# Profile IP 1.2.0

为每个 Chrome 个人资料的普通窗口单独设置代理。其他资料和无痕窗口沿用各自设置。代理服务由用户提供。

## 选择安装方式

| 协议 | Windows 组件 | 代理认证 |
| --- | --- | --- |
| HTTP / HTTPS | 无需安装 | 由 Chrome 处理，访问网页时按提示输入 |
| SOCKS5 | 需要新版转接程序 | 用户名与密码，支持 Clash 本机 HTTP 前置 |

1. 下载完整源码并解压到自己的固定目录。Windows 用户可双击 Verify.cmd 核对 SHA256SUMS。校验只覆盖清单内文件，无法防止清单与文件同时被替换。请从可信的 GitHub 提交获取文件。
2. 仅 SOCKS5 需要运行 Install.cmd。脚本自动校验后在本地编译并登记当前用户的 Chrome 通信组件。无需管理员权限。
3. 在目标个人资料打开 chrome://extensions，开启开发者模式，加载已解压的 extension 目录。
4. 选择协议，输入服务商提供的参数。开启后先访问普通网页完成可能的身份验证，再点「检测出口 IP」。

**升级旧版**　关闭所有资料中的代理，备份需要保留的参数。用新版完整文件覆盖原安装目录。SOCKS5 用户必须重新运行 Install.cmd。随后重新加载扩展并确认权限。请勿混用旧组件。已保存的旧配置不会自动变为会话模式，需点编辑重新输入并勾选「仅本次会话保留密码」。

## 凭据与权限

- 新 SOCKS5 配置默认仅会话保存。账号和密码经 Windows DPAPI 封装后只把凭据包保留在内存和 chrome.storage.session。地址、端口、前置和开关状态仍保存至本机。关闭代理会清除临时配置。浏览器重启或扩展重载后请重新输入，原固定代理规则可能仍在阻止连接。取消勾选则持久保存加密配置。此功能不能控制系统交换文件、转储或外部剪贴板。
- 本机代理只监听随机回环地址和端口，每次启动生成新的 32 字节随机密码。仅对当前本机端点、指定认证域和代理挑战应答。本地认证信息不转发给远端。此设计不能抵御已控制同一用户会话的恶意软件。
- SOCKS5 首次开启时请求所有网站权限，供 webRequest 与 webRequestAuthProvider 在不同站点响应代理认证。扩展不注入网页，也不请求 Cookie 或历史记录权限。网站授权可能持续到手动撤销。只使用原生 HTTP / HTTPS 时无需批准所有网站。Chrome 管理原生代理认证缓存，扩展不接收这两种协议的密码。
- 本机采用 HTTP 代理转 SOCKS5。HTTPS 通过 CONNECT 隧道传输，不解密 TLS。仅支持 TCP，普通 HTTP 采用短连接。远端 SOCKS5 密码认证及普通 HTTP 代理本身不加密传输，请使用可信网络。原生 HTTPS 代理要求服务商支持 TLS 且证书有效。
- privacy 限制 WebRTC 非代理 UDP 并关闭预测。转接失败时不主动切回直连。停用、移除扩展或其他策略接管均可能改变网络路径。请勿将此工具当作系统级断网保护。

## 手动检测

「检测出口 IP」访问 Cloudflare。「泄漏检测」中的「开始自检」会请求检测站点授权，并联系 bash.ws（随机域名与解析器）、api6.ipify.org（IPv6）和 Google STUN（WebRTC）。检测可能向这些服务暴露网络信息。只有点击才会主动探测，结果不保存。网页复查链接单独打开 BrowserLeaks 或 test-ipv6.com。

对照服务商分配的地址和自己的运营商检查结果。DNS 解析器与出口不同不一定代表泄漏。无结果可能是服务不可达、网络不支持、权限不足或浏览器限制，不能据此断言安全。

## 卸载与开发

先关闭所有资料中的代理，清除配置并移除扩展。仅安装过转接程序的用户需要在原目录运行 Uninstall.cmd。组件登记在 HKCU 下的 Software/Google/Chrome/NativeMessagingHosts/local.soloip.bridge。

Windows 10/11、.NET Framework 4.7.2+、Chrome 120+。在 Windows 下可运行以下离线测试。

```powershell
.\bridge\Build.cmd
node --test tests/config.test.mjs tests/privacy.test.mjs tests/bridge.test.cjs
node tests/browser.cjs
```

前三组测试需要 Node.js 22+。浏览器测试另需 playwright-core 和对应 Chrome for Testing。浏览器测试使用模拟上游，SOCKS5 测试副本预授网站权限并模拟 Native Messaging 消息通道，实际调用本机构建的转接程序。测试不等同于生产服务实测。

修改源码后使用 Python 3 运行 tools/checksums.py 更新校验清单，发布前复核变更。不要为了通过校验而在来源不明的下载包里重建清单。
