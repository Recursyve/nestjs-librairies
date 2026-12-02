import { Injectable } from "@nestjs/common";
import { Op, WhereOptions } from "sequelize";
import { AccessControlAdapter, AccessControlResources, DefaultExportAdapter, DefaultTranslateAdapter } from "./adapters";
import { DataFilterRepository } from "./data-filter.repository";
import { DataFilterService } from "./data-filter.service";
import { Attributes, Data } from "./decorators";
import { BaseFilter } from "./filter/base-filter";
import { FilterService } from "./filter/filter.service";
import { DataFilterScanner } from "./scanners/data-filter.scanner";
import { SequelizeModelScanner } from "./scanners/sequelize-model.scanner";
import { M } from "./sequelize.utils";
import { databaseFactory } from "./test/database.factory";
import { Places } from "./test/models/places/places.model";

/**
 * The access control restricts the *FromUser methods to a list of ids. The caller's where must
 * only narrow that list: an `id` in it must never replace the accessible ids.
 */

@Data(Places)
@Attributes(["id"])
class PlacesTest {}

@Injectable()
class PlacesTestFilter extends BaseFilter<PlacesTest> {
    public dataDefinition = PlacesTest;
}

class FixedIdsAccessControlAdapter extends AccessControlAdapter {
    constructor(private readonly ids: number[]) {
        super();
    }

    public async getResources<Users>(_model: typeof M, _user: Users): Promise<AccessControlResources> {
        return AccessControlResources.fromIds(this.ids);
    }
}

const user = { id: "user" } as any;

function createRepository(adapter: AccessControlAdapter): DataFilterRepository<PlacesTest> {
    return new DataFilterRepository<PlacesTest>(
        PlacesTest,
        new DataFilterScanner(),
        new SequelizeModelScanner(),
        adapter,
        new DefaultTranslateAdapter(),
        new DefaultExportAdapter()
    );
}

describe("access control where", () => {
    let accessible: number;
    let forbidden: number[];
    let repository: DataFilterRepository<PlacesTest>;

    beforeAll(async () => {
        await databaseFactory();
        const places = await Promise.all([Places.create(), Places.create(), Places.create()]);
        accessible = places[0].id;
        forbidden = [places[1].id, places[2].id];
        repository = createRepository(new FixedIdsAccessControlAdapter([accessible]));
    });

    describe("DataFilterRepository", () => {
        it("still returns the accessible resources", async () => {
            await expect(repository.findOneFromUser(user, { where: { id: accessible } })).resolves.toEqual(expect.objectContaining({ id: accessible }));
            await expect(repository.findAllFromUser(user)).resolves.toEqual([expect.objectContaining({ id: accessible })]);
            await expect(repository.countFromUser(user)).resolves.toBe(1);
            await expect(repository.findByPkFromUser(user, accessible)).resolves.toEqual(expect.objectContaining({ id: accessible }));
        });

        it("findOneFromUser does not let the where id replace the accessible ids", async () => {
            await expect(repository.findOneFromUser(user, { where: { id: forbidden[0] } })).resolves.toBeNull();
        });

        it("findAllFromUser does not let the where id replace the accessible ids", async () => {
            await expect(repository.findAllFromUser(user, { where: { id: forbidden } })).resolves.toEqual([]);
            await expect(repository.findAllFromUser(user, { where: { id: [accessible, ...forbidden] } })).resolves.toEqual([
                expect.objectContaining({ id: accessible })
            ]);
        });

        it("countFromUser does not let the where id replace the accessible ids", async () => {
            await expect(repository.countFromUser(user, { id: forbidden })).resolves.toBe(0);
        });

        it("findByPkFromUser returns nothing when no resource is accessible", async () => {
            const noAccess = createRepository(new FixedIdsAccessControlAdapter([]));
            await expect(noAccess.findByPkFromUser(user, forbidden[0])).resolves.toBeNull();
            await expect(noAccess.findAllFromUser(user, { where: { id: forbidden } })).resolves.toEqual([]);
        });
    });

    describe("FilterService", () => {
        it("keeps the accessible ids when the where has an id", async () => {
            const filterService = new FilterService<PlacesTest>(
                new FixedIdsAccessControlAdapter([accessible]),
                new DefaultTranslateAdapter(),
                new PlacesTestFilter(),
                new SequelizeModelScanner(),
                new DataFilterService(
                    new DataFilterScanner(),
                    new SequelizeModelScanner(),
                    new FixedIdsAccessControlAdapter([accessible]),
                    new DefaultTranslateAdapter(),
                    new DefaultExportAdapter()
                )
            );
            const service = filterService as unknown as {
                getAccessControlWhereCondition(where: WhereOptions | undefined, user: unknown): Promise<WhereOptions>;
            };

            const where = await service.getAccessControlWhereCondition({ id: forbidden }, user);
            await expect(Places.count({ where })).resolves.toBe(0);
            expect(where).toEqual({ [Op.and]: [{ id: [accessible] }, { id: forbidden }] });
        });
    });
});
