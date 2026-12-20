import Foundation

/// **Un champ lourd d'un modèle copié par valeur se range sur le tas** (#24909).
///
/// Une vue SwiftUI est une valeur, et le code générique de SwiftUI — compilé hors du module, donc jamais
/// spécialisé — réserve sur la pile la taille de chaque valeur de vue et de son `Body` à chaque étage qu'il
/// traverse. Un modèle de quelques kilo-octets recopié dans chaque sous-vue d'une cellule suffit alors à épuiser
/// la pile de 1 Mo du thread principal d'un iPhone en 150 cadres : c'est ce qui faisait planter l'ouverture du fil.
///
/// La boîte ramène le champ à un pointeur. Elle est IMMUABLE : une copie du modèle la partage, une écriture en pose
/// une neuve, donc la sémantique de valeur tient sans verrou et la boîte est vraiment `Sendable`. Réservée aux champs
/// lus souvent et écrits rarement. L'égalité et l'encodage restent ceux du modèle hôte, qui les écrit lui-même.
@propertyWrapper
public struct HeapBoxed<Value: Sendable>: Sendable {
    private final class Box: Sendable {
        let value: Value
        init(_ value: Value) { self.value = value }
    }

    private var box: Box

    public init(wrappedValue: Value) { box = Box(wrappedValue) }

    public var wrappedValue: Value {
        get { box.value }
        set { box = Box(newValue) }
    }
}
