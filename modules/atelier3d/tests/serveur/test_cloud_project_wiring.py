"""Les projets lus dans le cloud sont bien des projets de l’atelier, et non ceux de la bibliothèque amont (#536, lot 5a)."""

import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from anycubic.project import CloudProject
from anycubic.cloud_functions import CloudAPIFunctions


class CloudProjectWiringTest(unittest.IsolatedAsyncioTestCase):
    async def test_project_list_builds_workshop_projects(self):
        api = SimpleNamespace(_fetch_api_resp=AsyncMock(return_value={"data": [{"id": 1}]}))
        project = object()
        with patch.object(CloudProject, "from_list_json", return_value=project) as build:
            projects = await CloudAPIFunctions.list_all_projects(api)

        self.assertEqual(projects, [project])
        build.assert_called_once_with(api, {"id": 1})

    async def test_gcode_info_builds_workshop_project(self):
        api = SimpleNamespace(_fetch_api_resp=AsyncMock(return_value={"data": {"id": 2}}))
        project = object()
        with patch.object(CloudProject, "from_gcode_json", return_value=project) as build:
            result = await CloudAPIFunctions.fetch_project_gcode_info_fdm(api, 2)

        self.assertIs(result, project)
        build.assert_called_once_with(api, {"id": 2})


if __name__ == "__main__":
    unittest.main()
