import Capacitor
import Foundation

@objc(QurbaApiPlugin)
class QurbaApiPlugin: CAPPlugin, CAPBridgedPlugin, URLSessionTaskDelegate {
    let identifier = "QurbaApiPlugin"
    let jsName = "QurbaApi"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "configuration", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "request", returnType: CAPPluginReturnPromise)
    ]

    private static let maxBody = 8 * 1024 * 1024
    private static let maxResponse = 16 * 1024 * 1024
    private static let methods: Set<String> = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"]

    private var origin: String { getConfig().getString("origin", "") ?? "" }

    private lazy var session: URLSession = {
        let config = URLSessionConfiguration.default
        config.urlCache = nil
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        config.timeoutIntervalForRequest = 45
        return URLSession(configuration: config, delegate: self, delegateQueue: nil)
    }()

    @objc func configuration(_ call: CAPPluginCall) {
        call.resolve(["origin": origin])
    }

    @objc func request(_ call: CAPPluginCall) {
        guard let base = URL(string: origin), base.scheme == "https", let host = base.host,
              let path = call.getString("path"), path.hasPrefix("/api/"),
              let url = URL(string: path, relativeTo: base)?.absoluteURL,
              url.scheme == base.scheme, url.host == host, url.port == base.port, url.fragment == nil,
              url.path.hasPrefix("/api/"), !url.path.contains("\\"),
              !url.path.split(separator: "/").contains(where: { $0 == "." || $0 == ".." }),
              let method = call.getString("method"), Self.methods.contains(method) else {
            call.reject("Invalid preview API request")
            return
        }

        var request = URLRequest(url: url)
        request.httpMethod = method
        request.setValue("Qurba iPhone", forHTTPHeaderField: "User-Agent")
        if let contentType = call.getString("contentType") {
            request.setValue(contentType, forHTTPHeaderField: "Content-Type")
        }
        if let encoded = call.getString("body") {
            guard encoded.utf8.count <= 4 * ((Self.maxBody + 2) / 3),
                  let body = Data(base64Encoded: encoded), body.count <= Self.maxBody else {
                call.reject("Preview API body is too large")
                return
            }
            request.httpBody = body
        }

        // Foundation owns the persisted cookie jar. Send only response data and its media type over the bridge.
        session.dataTask(with: request) { data, response, error in
            guard error == nil, let response = response as? HTTPURLResponse,
                  !(300..<400).contains(response.statusCode), let data, data.count <= Self.maxResponse else {
                call.reject("Preview API request failed")
                return
            }
            call.resolve([
                "status": response.statusCode,
                "contentType": response.value(forHTTPHeaderField: "Content-Type") ?? "",
                "body": data.base64EncodedString()
            ])
        }.resume()
    }

    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

class QurbaBridgeViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(QurbaApiPlugin())
    }
}
