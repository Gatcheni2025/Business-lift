import Flutter
import UIKit
import UniformTypeIdentifiers

public class WorkDocumentsPlugin: NSObject, FlutterPlugin, UIDocumentPickerDelegate {
  private var pending: FlutterResult?
  private var staging: URL?
  private var saving = false
  private let limit = 524288
  public static func register(with registrar: FlutterPluginRegistrar) {
    let channel = FlutterMethodChannel(name:"za.co.teyza/work_documents",binaryMessenger:registrar.messenger())
    registrar.addMethodCallDelegate(WorkDocumentsPlugin(),channel:channel)
  }
  private func finish(_ value: Any?) {
    if let path=staging { try? FileManager.default.removeItem(at:path) }
    staging=nil
    let reply=pending;pending=nil;reply?(value)
  }
  public func handle(_ call: FlutterMethodCall,result: @escaping FlutterResult) {
    guard pending==nil else {result(FlutterError(code:"PDF",message:"Document picker busy",details:nil));return}
    guard call.method=="pickPdf" || call.method=="savePdf" else {result(FlutterMethodNotImplemented);return}
    guard #available(iOS 14.0, *) else {result(FlutterError(code:"PDF",message:"iOS 14 or later required",details:nil));return}
    guard let window=UIApplication.shared.connectedScenes.compactMap({$0 as? UIWindowScene}).flatMap({$0.windows}).first(where:{$0.isKeyWindow}),var top=window.rootViewController else {result(FlutterError(code:"PDF",message:"Document picker unavailable",details:nil));return}
    while let presented=top.presentedViewController { top=presented }
    pending=result;saving=call.method=="savePdf"
    do {
      let picker: UIDocumentPickerViewController
      if saving {
        guard let typed=call.arguments as? FlutterStandardTypedData, !typed.data.isEmpty, typed.data.count<=limit else {throw NSError(domain:"PDF",code:1)}
        let dir=FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString,isDirectory:true)
        try FileManager.default.createDirectory(at:dir,withIntermediateDirectories:false,attributes:[.protectionKey:FileProtectionType.complete])
        staging=dir;let pdf=dir.appendingPathComponent("Teyza-CV.pdf")
        try typed.data.write(to:pdf,options:[.atomic,.completeFileProtection])
        picker=UIDocumentPickerViewController(forExporting:[pdf],asCopy:true)
      } else { picker=UIDocumentPickerViewController(forOpeningContentTypes:[.pdf],asCopy:false) }
      picker.delegate=self;picker.allowsMultipleSelection=false;top.present(picker,animated:true)
    } catch {finish(FlutterError(code:"PDF",message:"Unable to open document picker",details:nil))}
  }
  public func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {finish(saving ? false : nil)}
  public func documentPicker(_ controller: UIDocumentPickerViewController,didPickDocumentsAt urls:[URL]) {
    if saving {finish(true);return}
    guard let url=urls.first else {finish(nil);return}
    let access=url.startAccessingSecurityScopedResource()
    defer {if access {url.stopAccessingSecurityScopedResource()}}
    do {
      let file=try FileHandle(forReadingFrom:url);defer {file.closeFile()}
      let bytes=file.readData(ofLength:limit+1)
      guard !bytes.isEmpty,bytes.count<=limit else {throw NSError(domain:"PDF",code:2)}
      finish(FlutterStandardTypedData(bytes:bytes))
    } catch {finish(FlutterError(code:"PDF",message:"Unable to read PDF (maximum 512 KB)",details:nil))}
  }
}
