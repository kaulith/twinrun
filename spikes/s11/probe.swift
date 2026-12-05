import CFNetwork
import Foundation

// S11 probe: run inside the simulator with `simctl spawn`; prints the proxy settings CFNetwork
// sees, then fetches each URL given with a default URLSession.
print("proxies:", CFNetworkCopySystemProxySettings()?.takeRetainedValue() ?? [:] as CFDictionary)
let done = DispatchSemaphore(value: 0)
for argument in CommandLine.arguments.dropFirst() {
  URLSession.shared.dataTask(with: URL(string: argument)!) { data, response, error in
    let status = (response as? HTTPURLResponse)?.statusCode ?? 0
    print(argument, status, error.map { "\($0.localizedDescription)" } ?? String(decoding: (data ?? Data()).prefix(60), as: UTF8.self))
    done.signal()
  }.resume()
  done.wait()
}
