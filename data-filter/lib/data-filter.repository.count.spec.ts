import { Op } from "sequelize";
import { AccessControlAdapter, AccessControlResources, DefaultExportAdapter, DefaultTranslateAdapter } from "./adapters";
import { DefaultAccessControlAdapter } from "./adapters";
import { DataFilterRepository } from "./data-filter.repository";
import { Attributes, Count, Data, Path } from "./decorators";
import { M } from "./sequelize.utils";
import { DataFilterScanner } from "./scanners/data-filter.scanner";
import { SequelizeModelScanner } from "./scanners/sequelize-model.scanner";
import { databaseFactory } from "./test/database.factory";
import { Places } from "./test/models/places/places.model";
import { Systems } from "./test/models/systems/systems.model";

/**
 * Custom aggregate attributes (`@Count`) make `generateFindOptions` add a `GROUP BY id`.
 * `Model.count` returns one row per group when it receives a `group` option, so the
 * repository counts have to drop it to keep returning the number of root rows.
 */

@Data(Places)
@Attributes(["id"])
@Count("systemsCount", { attribute: "id", path: "systems" })
@Count("withFileNumber", {
    attribute: "id",
    path: "systems",
    where: { file_number: () => ({ [Op.not]: null }) }
})
class PlacesWithCountsTest {}

@Data(Systems)
@Attributes(["id", "file_number"])
class SystemsWithNestedCountTest {
    @Path("place")
    @Attributes(["id"])
    @Count("siblingSystemsCount", { attribute: "id", path: "systems" })
    place?: Places;
}

class FixedIdsAccessControlAdapter extends AccessControlAdapter {
    constructor(private readonly ids: number[]) {
        super();
    }

    public async getResources<Users>(_model: typeof M, _user: Users): Promise<AccessControlResources> {
        return AccessControlResources.fromIds(this.ids);
    }
}

function createRepository<T>(dataDefinition: new () => T, accessControlAdapter: AccessControlAdapter = new DefaultAccessControlAdapter()) {
    return new DataFilterRepository<T>(
        dataDefinition,
        new DataFilterScanner(),
        new SequelizeModelScanner(),
        accessControlAdapter,
        new DefaultTranslateAdapter(),
        new DefaultExportAdapter()
    );
}

describe("DataFilterRepository count with grouped custom attributes", () => {
    let placeIds: number[];

    beforeAll(async () => {
        await databaseFactory();

        // 3 places: one with 3 systems (2 with a file number), one with 1 system, one without systems.
        const places = await Promise.all([Places.create(), Places.create(), Places.create()]);
        placeIds = places.map((place) => place.id);
        await Systems.bulkCreate([
            { place_id: placeIds[0], file_number: "A-1" },
            { place_id: placeIds[0], file_number: "A-2" },
            { place_id: placeIds[0], file_number: null },
            { place_id: placeIds[1], file_number: "B-1" }
        ]);
    });

    describe("root custom attributes", () => {
        let repository: DataFilterRepository<PlacesWithCountsTest>;

        beforeAll(() => {
            repository = createRepository(PlacesWithCountsTest);
        });

        it("groups the find options by id", () => {
            expect(repository.generateFindOptions().group).toEqual(["id"]);
        });

        it("count drops the group option before calling Model.count", async () => {
            const spy = jest.spyOn(Places, "count");
            try {
                await repository.count();
                expect(spy).toHaveBeenCalledTimes(1);
                expect(spy.mock.calls[0][0]).not.toHaveProperty("group");
            } finally {
                spy.mockRestore();
            }
        });

        it("count returns the number of root rows instead of one row per group", async () => {
            const count = await repository.count();
            expect(typeof count).toBe("number");
            expect(count).toBe(3);
        });

        it("count applies the where condition", async () => {
            await expect(repository.count({ id: placeIds[0] })).resolves.toBe(1);
            await expect(repository.count({ id: { [Op.in]: [placeIds[0], placeIds[2]] } })).resolves.toBe(2);
        });
    });

    describe("countFromUser", () => {
        it("drops the group option and returns the number of accessible root rows", async () => {
            const repository = createRepository(PlacesWithCountsTest, new FixedIdsAccessControlAdapter([placeIds[0], placeIds[1]]));
            const spy = jest.spyOn(Places, "count");
            try {
                const count = await repository.countFromUser({ id: "user" } as any);
                expect(spy.mock.calls[0][0]).not.toHaveProperty("group");
                expect(typeof count).toBe("number");
                expect(count).toBe(2);
            } finally {
                spy.mockRestore();
            }
        });

        it("combines the access control with a where on the joined path without counting duplicates", async () => {
            const repository = createRepository(PlacesWithCountsTest, new FixedIdsAccessControlAdapter([placeIds[0], placeIds[2]]));
            // Place 0 matches through 2 systems, place 2 has no system and place 1 is not accessible.
            await expect(
                repository.countFromUser({ id: "user" } as any, { "$systems.file_number$": { [Op.not]: null } })
            ).resolves.toBe(1);
        });
    });

    describe("custom attributes on an included path", () => {
        let repository: DataFilterRepository<SystemsWithNestedCountTest>;

        beforeAll(() => {
            repository = createRepository(SystemsWithNestedCountTest);
        });

        it("groups the find options by id", () => {
            expect(repository.generateFindOptions().group).toEqual(["id"]);
        });

        it("count returns the number of root rows", async () => {
            const count = await repository.count();
            expect(typeof count).toBe("number");
            expect(count).toBe(4);
        });

        it("count applies the where condition", async () => {
            await expect(repository.count({ place_id: placeIds[0] })).resolves.toBe(3);
        });
    });
});
