/**
 * Les membres d'une conversation pour les suggestions « @ » : QUI est là se lit dans `participant`, sa FICHE
 * dans `user` (#26473). `others` : des comptes lisibles qui n'y siègent pas (un ami, un contact).
 */
type Account = { readonly id: string; readonly [column: string]: unknown };
type Seat = { readonly user: Account | null };
type Mock = { mockResolvedValue: (rows: unknown) => unknown; mockImplementation: (read: (args: never) => unknown) => unknown };
type MentionPrisma = { readonly participant: { readonly findMany: Mock }; readonly user: { readonly findMany: Mock } };

export const seatsOf = (members: readonly Seat[]) => members.map(({ user }) => ({ userId: user?.id ?? null }));

export function seatMembers(prisma: MentionPrisma, members: readonly Seat[], others: readonly Account[] = []): void {
  const accounts = [...members.flatMap(({ user }) => user ?? []), ...others];
  prisma.participant.findMany.mockResolvedValue(seatsOf(members));
  prisma.user.findMany.mockImplementation(async ({ where }: { where: { id?: { in?: readonly string[] } } }) =>
    accounts.filter(({ id }) => where.id?.in?.includes(id)));
}
