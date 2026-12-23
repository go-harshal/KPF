// Prints the words in a screenshot (macOS text recognition), so that the build log says what was on the iPhone screen.
// Use: swift read-screen.swift <png>
import Foundation
import Vision

let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
try VNImageRequestHandler(url: URL(fileURLWithPath: CommandLine.arguments[1])).perform([request])
print((request.results ?? []).compactMap { $0.topCandidates(1).first?.string }.joined(separator: " | "))
