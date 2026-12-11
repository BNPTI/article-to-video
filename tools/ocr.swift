// Prints the text macOS Vision finds in an image (one line per observation, with confidence).
// Used by the visuals step to reject generated images that contain letters, which presets forbid.
import Foundation
import Vision
import AppKit

let path = CommandLine.arguments[1]
guard let image = NSImage(contentsOfFile: path), let cg = image.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
  FileHandle.standardError.write("cannot read \(path)\n".data(using: .utf8)!)
  exit(2)
}
let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
request.usesLanguageCorrection = false
try VNImageRequestHandler(cgImage: cg).perform([request])
for obs in request.results ?? [] {
  if let top = obs.topCandidates(1).first { print(String(format: "%.2f\t%@", top.confidence, top.string)) }
}
