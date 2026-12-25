function validateId(req, res, next) {
    if (!/^\d+$/.test(req.params.id) || Number(req.params.id) < 1 || Number(req.params.id) > 2147483647) {
        return res.status(400).json({ success: false, message: 'Invalid city ID' });
    }
    next();
}

function validateName(req, res, next) {
    const name = req.body?.name;
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 255 ||
        Object.keys(req.body).length !== 1) {
        return res.status(400).json({ success: false, message: 'Provide only a city name of 1–255 characters' });
    }
    req.body.name = name.trim();
    next();
}

module.exports = { validateId, validateName };
