import XCTest
@testable import MeeshySDK

/// `GET /link-preview` (#26656) : la page est lue par la passerelle, et chaque refus dit s'il faut lire soi-même.
final class LinkPreviewServiceTests: XCTestCase {

    private static let page = "https://exemple.org/article"

    private func makeSUT() -> (service: LinkPreviewService, api: MockAPIClient) {
        let api = MockAPIClient()
        return (LinkPreviewService(api: api), api)
    }

    func test_preview_readPage_isOneRequestCarryingTheAddress() async {
        let (service, api) = makeSUT()
        api.stubWire("/link-preview", json: """
        {"success":true,"data":{"title":"Un titre","description":null,"siteName":"Exemple",\
        "image":{"data":"/9j/4A==","width":600,"height":315}}}
        """)

        let answer = await service.preview(of: Self.page)

        XCTAssertEqual(answer, .read(ServedLinkPreview(title: "Un titre", description: nil, siteName: "Exemple",
                                                       image: .init(data: "/9j/4A=="))))
        XCTAssertEqual(api.requestCount, 1)
        XCTAssertEqual(api.lastRequest?.method, "GET")
        XCTAssertEqual(api.lastRequest?.queryItems, [URLQueryItem(name: "url", value: Self.page)])
    }

    func test_preview_nothingServed_isSilent() async {
        let (service, api) = makeSUT()
        api.stubWire("/link-preview", json: #"{"success":true,"data":null}"#)

        let answer = await service.preview(of: Self.page)

        XCTAssertEqual(answer, .silent)
    }

    func test_preview_olderGatewayOrGuest_isNotOffered() async {
        let refusals: [MeeshyError] = [
            .server(statusCode: 404, message: "Route GET:/api/v1/link-preview not found"),
            .forbidden(reason: "Registered user required", body: nil),
        ]
        for refusal in refusals {
            let (service, api) = makeSUT()
            api.stubError("/link-preview", error: refusal)

            let answer = await service.preview(of: Self.page)

            XCTAssertEqual(answer, .notOffered, "\(refusal)")
        }
    }

    func test_preview_refusedAddress_isSilent() async {
        let (service, api) = makeSUT()
        api.stubError("/link-preview", error: MeeshyError.server(statusCode: 400, message: "INVALID_URL"))

        let answer = await service.preview(of: Self.page)

        XCTAssertEqual(answer, .silent)
    }

    func test_preview_noAnswer_isFailed() async {
        let failures: [Error] = [
            MeeshyError.server(statusCode: 503, message: "panne"),
            MeeshyError.server(statusCode: 429, message: "patience"),
            URLError(.notConnectedToInternet),
        ]
        for failure in failures {
            let (service, api) = makeSUT()
            api.stubError("/link-preview", error: failure)

            let answer = await service.preview(of: Self.page)

            XCTAssertEqual(answer, .failed, "\(failure)")
        }
    }

    func test_imageBytes_areTheDecodedPicture_andNothingWhenUnreadable() {
        XCTAssertEqual(ServedLinkPreview.Image(data: "/9j/4A==").bytes, Data([0xFF, 0xD8, 0xFF, 0xE0]))
        XCTAssertNil(ServedLinkPreview.Image(data: "pas du base64 !").bytes)
        XCTAssertNil(ServedLinkPreview.Image(data: "").bytes)
    }
}
